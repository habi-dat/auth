'use server'

import { prisma } from '@habidat/db'
import { revalidatePath } from 'next/cache'
import { createAuditLog } from '@/lib/audit'
import { createSyncEvent, dispatchLdapSyncAfterCommit } from '@/lib/sync/create-sync-event'
import { planLdapRetry } from '@/lib/sync/plan-ldap-retry'
import { adminAction } from './client'

export interface RetryFailedLdapSyncsResult {
  users: number
  groups: number
  deletes: number
  superseded: number
}

/** Replace all FAILED LDAP sync events with fresh ones (see planLdapRetry). */
export const retryFailedLdapSyncsAction = adminAction.action(
  async ({ ctx }): Promise<RetryFailedLdapSyncsResult> => {
    const failed = await prisma.syncEvent.findMany({
      where: { target: 'LDAP', status: 'FAILED' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        entityType: true,
        entityId: true,
        operation: true,
        payload: true,
        createdAt: true,
      },
    })
    if (failed.length === 0) return { users: 0, groups: 0, deletes: 0, superseded: 0 }

    const idsOf = (type: string) => [
      ...new Set(failed.filter((e) => e.entityType === type).map((e) => e.entityId)),
    ]
    const deletePayloads = failed
      .filter((e) => e.operation === 'DELETE')
      .map((e) => (e.payload ?? {}) as { ldapDn?: string; username?: string; slug?: string })
    const deleteDns = deletePayloads.flatMap((p) => (p.ldapDn ? [p.ldapDn] : []))
    const userIds = idsOf('USER')
    const groupIds = idsOf('GROUP')

    const [users, groups, userEvents] = await Promise.all([
      prisma.user.findMany({
        where: {
          OR: [
            { id: { in: userIds } },
            { ldapDn: { in: deleteDns, mode: 'insensitive' } },
            { username: { in: deletePayloads.flatMap((p) => (p.username ? [p.username] : [])) } },
          ],
        },
        select: { id: true, username: true, ldapDn: true },
      }),
      prisma.group.findMany({
        where: {
          OR: [
            { id: { in: groupIds } },
            { ldapDn: { in: deleteDns, mode: 'insensitive' } },
            { slug: { in: deletePayloads.flatMap((p) => (p.slug ? [p.slug] : [])) } },
          ],
        },
        select: { id: true, slug: true, ldapDn: true },
      }),
      prisma.syncEvent.findMany({
        where: { target: 'LDAP', entityType: 'USER', entityId: { in: userIds } },
        select: { entityId: true, status: true, payload: true, createdAt: true },
      }),
    ])

    const plan = planLdapRetry({ failed, userEvents, users, groups })

    // Deletes first, then users, then groups: a group sync needs its members' DNs.
    const eventIds = await prisma.$transaction(async (tx) => {
      await tx.syncEvent.updateMany({
        where: { id: { in: plan.supersededIds }, status: 'FAILED' },
        data: { status: 'SUPERSEDED' },
      })
      const ids: string[] = []
      for (const del of plan.deletes) {
        const ev = await createSyncEvent(tx, { target: 'LDAP', operation: 'DELETE', ...del })
        ids.push(ev.id)
      }
      for (const user of plan.users) {
        const ev = await createSyncEvent(tx, {
          target: 'LDAP',
          operation: 'UPDATE',
          entityType: 'USER',
          entityId: user.userId,
          payload: user,
        })
        ids.push(ev.id)
      }
      for (const group of plan.groups) {
        const ev = await createSyncEvent(tx, {
          target: 'LDAP',
          operation: 'UPDATE',
          entityType: 'GROUP',
          entityId: group.groupId,
          payload: group,
        })
        ids.push(ev.id)
      }
      return ids
    })

    for (const id of eventIds) {
      await dispatchLdapSyncAfterCommit(id, 'LDAP')
    }

    const result = {
      users: plan.users.length,
      groups: plan.groups.length,
      deletes: plan.deletes.length,
      superseded: plan.supersededIds.length,
    }
    await createAuditLog({
      actorId: ctx.session.user.id,
      action: 'UPDATE',
      entityType: 'SETTING',
      entityId: 'ldap-sync-retry',
      newValue: result,
      entityName: 'Retry failed LDAP syncs',
    })

    revalidatePath('/sync')
    return result
  }
)
