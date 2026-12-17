import { z } from 'zod'

/**
 * Email input stored on users and invites. better-auth lowercases the email
 * before its (case-sensitive) lookup on sign-in and password reset, so a stored
 * address with capitals can never log in. Normalize before every write.
 */
export function emailSchema(message?: string) {
  return z.string().trim().toLowerCase().pipe(z.email(message))
}
