import type { SyncEvent, SyncStatus } from '@habidat/db'

export type FailedLdapEvent = Pick<
  SyncEvent,
  'id' | 'entityType' | 'entityId' | 'operation' | 'payload' | 'createdAt'
>

/** Any LDAP USER event of an affected user; only those carrying a password hash count. */
export type UserLdapEvent = Pick<SyncEvent, 'entityId' | 'payload' | 'createdAt'> & {
  status: SyncStatus
}

export interface LdapRetryInput {
  failed: FailedLdapEvent[]
  userEvents: UserLdapEvent[]
  /** Users that exist now: every affected id plus any holding a DN or username a delete names. */
  users: { id: string; username: string; ldapDn: string | null }[]
  /** Groups that exist now: every affected id plus any holding a DN or slug a delete names. */
  groups: { id: string; slug: string; ldapDn: string | null }[]
}

export type LdapRetryDelete =
  | { entityType: 'USER'; entityId: string; payload: { ldapDn: string; username: string } }
  | { entityType: 'GROUP'; entityId: string; payload: { ldapDn: string; slug: string } }

export interface LdapRetryPlan {
  users: { userId: string; hashedPassword?: string }[]
  groups: { groupId: string }[]
  deletes: LdapRetryDelete[]
  supersededIds: string[]
}

/**
 * Turn failed LDAP events into fresh ones instead of replaying them: an old
 * payload could overwrite a newer password or delete an entry that a new user
 * or group took over since.
 *
 * - An existing user or group gets one sync from its current data.
 * - A user's password goes along only when its latest password event never
 *   completed, so LDAP still lacks it.
 * - A delete repeats only when no existing user or group holds that DN or
 *   that username or slug.
 * - Every failed event is superseded, also when nothing is left to do.
 */
export function planLdapRetry(input: LdapRetryInput): LdapRetryPlan {
  const usersById = new Map(input.users.map((u) => [u.id, u]))
  const groupsById = new Map(input.groups.map((g) => [g.id, g]))
  const dnsInUse = new Set(
    [...input.users, ...input.groups].flatMap((e) => (e.ldapDn ? [normalizeDn(e.ldapDn)] : []))
  )
  const usernames = new Set(input.users.map((u) => u.username))
  const slugs = new Set(input.groups.map((g) => g.slug))

  const userIds = new Set<string>()
  const groupIds = new Set<string>()
  const deletes = new Map<string, LdapRetryDelete>()

  for (const event of input.failed) {
    if (event.operation === 'DELETE') {
      const del = toDelete(event)
      if (!del) continue
      const dn = normalizeDn(del.payload.ldapDn)
      const nameTaken =
        del.entityType === 'USER'
          ? usernames.has(del.payload.username)
          : slugs.has(del.payload.slug)
      const entityExists =
        del.entityType === 'USER' ? usersById.has(del.entityId) : groupsById.has(del.entityId)
      if (!dnsInUse.has(dn) && !nameTaken && !entityExists) deletes.set(dn, del)
      continue
    }
    if (event.entityType === 'USER' && usersById.has(event.entityId)) userIds.add(event.entityId)
    if (event.entityType === 'GROUP' && groupsById.has(event.entityId)) groupIds.add(event.entityId)
  }

  const pendingPasswords = latestUndeliveredPasswords(input.userEvents)

  return {
    users: [...userIds].map((userId) => {
      const hashedPassword = pendingPasswords.get(userId)
      return hashedPassword ? { userId, hashedPassword } : { userId }
    }),
    groups: [...groupIds].map((groupId) => ({ groupId })),
    deletes: [...deletes.values()],
    supersededIds: input.failed.map((e) => e.id),
  }
}

/** Per user, the password of its latest password event, if that event did not complete. */
function latestUndeliveredPasswords(events: UserLdapEvent[]): Map<string, string> {
  const latest = new Map<string, { at: number; status: SyncStatus; hash: string }>()
  for (const event of events) {
    const hash = stringField(event.payload, 'hashedPassword')
    if (!hash) continue
    const at = event.createdAt.getTime()
    const current = latest.get(event.entityId)
    if (!current || at > current.at) latest.set(event.entityId, { at, status: event.status, hash })
  }
  const result = new Map<string, string>()
  for (const [userId, { status, hash }] of latest) {
    if (status !== 'COMPLETED') result.set(userId, hash)
  }
  return result
}

function toDelete(event: FailedLdapEvent): LdapRetryDelete | null {
  const ldapDn = stringField(event.payload, 'ldapDn')
  if (!ldapDn) return null
  if (event.entityType === 'USER') {
    const username = stringField(event.payload, 'username')
    return username
      ? { entityType: 'USER', entityId: event.entityId, payload: { ldapDn, username } }
      : null
  }
  if (event.entityType === 'GROUP') {
    const slug = stringField(event.payload, 'slug')
    return slug
      ? { entityType: 'GROUP', entityId: event.entityId, payload: { ldapDn, slug } }
      : null
  }
  return null
}

function stringField(payload: unknown, key: string): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

function normalizeDn(dn: string): string {
  return dn.trim().toLowerCase()
}
