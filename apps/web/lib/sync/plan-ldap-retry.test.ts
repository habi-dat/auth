import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { type FailedLdapEvent, planLdapRetry, type UserLdapEvent } from './plan-ldap-retry'

const at = (day: number) => new Date(Date.UTC(2026, 11, day))

function failed(
  id: string,
  entityType: FailedLdapEvent['entityType'],
  entityId: string,
  operation: FailedLdapEvent['operation'],
  payload: object,
  day = 1
): FailedLdapEvent {
  return { id, entityType, entityId, operation, payload, createdAt: at(day) }
}

function userEvent(
  entityId: string,
  status: UserLdapEvent['status'],
  day: number,
  hashedPassword?: string
): UserLdapEvent {
  return {
    entityId,
    status,
    createdAt: at(day),
    payload: hashedPassword ? { userId: entityId, hashedPassword } : { userId: entityId },
  }
}

const tete = { id: 'u1', username: 'tete', ldapDn: null }
const malaZerin = { id: 'g1', slug: 'mala-zerin', ldapDn: 'cn=mala-zerin,ou=groups,dc=x' }

describe('planLdapRetry', () => {
  it('queues one sync per existing user and group and supersedes every failed event', () => {
    const plan = planLdapRetry({
      failed: [
        failed('e1', 'USER', 'u1', 'CREATE', { userId: 'u1' }),
        failed('e2', 'USER', 'u1', 'UPDATE', { userId: 'u1' }, 2),
        failed('e3', 'GROUP', 'g1', 'UPDATE', { groupId: 'g1' }),
        failed('e4', 'USER', 'gone', 'UPDATE', { userId: 'gone' }),
      ],
      userEvents: [],
      users: [tete],
      groups: [malaZerin],
    })
    assert.deepEqual(plan.users, [{ userId: 'u1' }])
    assert.deepEqual(plan.groups, [{ groupId: 'g1' }])
    assert.deepEqual(plan.deletes, [])
    assert.deepEqual(plan.supersededIds, ['e1', 'e2', 'e3', 'e4'])
  })

  it('carries the latest password only when it never reached LDAP', () => {
    const base = {
      failed: [failed('e1', 'USER', 'u1', 'CREATE', { userId: 'u1', hashedPassword: 'old' })],
      users: [tete],
      groups: [],
    }

    const undelivered = planLdapRetry({
      ...base,
      userEvents: [userEvent('u1', 'FAILED', 1, 'old'), userEvent('u1', 'FAILED', 3, 'new')],
    })
    assert.deepEqual(undelivered.users, [{ userId: 'u1', hashedPassword: 'new' }])

    const deliveredLater = planLdapRetry({
      ...base,
      userEvents: [userEvent('u1', 'FAILED', 1, 'old'), userEvent('u1', 'COMPLETED', 3, 'new')],
    })
    assert.deepEqual(deliveredLater.users, [{ userId: 'u1' }])

    const profileUpdateAfter = planLdapRetry({
      ...base,
      userEvents: [userEvent('u1', 'FAILED', 1, 'old'), userEvent('u1', 'COMPLETED', 3)],
    })
    assert.deepEqual(profileUpdateAfter.users, [{ userId: 'u1', hashedPassword: 'old' }])
  })

  it('repeats a delete only when nothing holds its DN, username or slug', () => {
    const userDelete = (id: string, username: string) =>
      failed(id, 'USER', `del-${id}`, 'DELETE', {
        ldapDn: `uid=${username},ou=users,dc=x`,
        username,
      })
    const plan = planLdapRetry({
      failed: [
        userDelete('e1', 'left'),
        userDelete('e2', 'tete'), // username taken by a new account
        failed('e3', 'GROUP', 'old-g', 'DELETE', {
          ldapDn: 'CN=Mala-Zerin,ou=groups,dc=x', // DN in use, other case
          slug: 'renamed',
        }),
        failed('e4', 'GROUP', 'old-g2', 'DELETE', {
          ldapDn: 'cn=gone,ou=groups,dc=x',
          slug: 'gone',
        }),
        failed('e5', 'USER', 'never', 'DELETE', { ldapDn: '', username: 'never' }),
        userDelete('e6', 'left'), // same DN twice
      ],
      userEvents: [],
      users: [tete],
      groups: [malaZerin],
    })
    assert.deepEqual(plan.deletes, [
      {
        entityType: 'USER',
        entityId: 'del-e6',
        payload: { ldapDn: 'uid=left,ou=users,dc=x', username: 'left' },
      },
      {
        entityType: 'GROUP',
        entityId: 'old-g2',
        payload: { ldapDn: 'cn=gone,ou=groups,dc=x', slug: 'gone' },
      },
    ])
    assert.equal(plan.supersededIds.length, 6)
  })
})
