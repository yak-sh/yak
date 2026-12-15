// Bind the host's phone provider to the account's invite page.
import { caught } from '@yaks/workerd/defects'
import type { Invitation } from '@yaks/platform/account-rows'
import { invitation as invite } from '@yaks/platform/referral'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'
import { phoneOf, textable } from './phones.ts'

/**
 * The number a friend texts to sign up: the platform sender's own
 * (`PHONE_SENDER`'s `number`, else the one its provider picks). Null until
 * signing up by text is on (`TEXT_SIGNUP`) and where no provider holds a key
 * here, so the invite offers no text nobody would read; a provider that can't
 * say just now is reported, and the invite offers the letter alone.
 */
let numberOf = async (env: Env): Promise<string | null> => {
  if (!await textable(env)) return null
  try {
    return await (await phoneOf(env)).from() ?? null
  } catch (e) {
    caught(e, { request: 'invite number' })
    return null
  }
}

export let invitation = (
  env: Env,
  dir: Directory,
  person: string,
): Promise<Invitation> => invite(env, dir, person, () => numberOf(env))
