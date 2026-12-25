import type { Directory } from '@yaks/platform/directory-client'
import { standingsOf } from './friend-standing.ts'
import { EID, refuse, text } from '@yaks/tools/arguments'

/** The sign-in email of one of `person`'s confirmed friends, for the tools
 * that take a friend (`FRIEND`) where they would take an address. */
export let friendEmail = async (
  dir: Directory,
  person: string,
  friend: unknown,
): Promise<string> => {
  let other = text(friend, 'friend')
  let standing = EID.test(other)
    ? (await standingsOf(dir, person)).get(other)?.standing
    : undefined
  if (standing != 'friend') {
    throw refuse('arguments', 'Choose someone from your friend list.')
  }
  let email = await dir.emailAt(other)
  if (!email) {
    throw refuse(
      'missing',
      `${
        await dir.nameAt(other) ?? 'Your friend'
      } has no sign-in email on yaks.app yet. Ask them for one.`,
    )
  }
  return email
}

/** The address a call names: its `friend`'s, else its `email`. */
export let recipientOf = (
  dir: Directory,
  person: string,
  args: Record<string, unknown>,
): Promise<string> | string =>
  args.friend != null
    ? friendEmail(dir, person, args.friend)
    : args.email != null
    ? text(args.email, 'email')
    : Promise.reject(refuse('arguments', 'Choose a friend or give an email.'))
