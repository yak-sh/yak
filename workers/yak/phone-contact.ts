// Proving a new number is shared by settings and conversation contacts.
// Existing holders keep their number; only a texted code can replace it.
import { ledger } from './model-spend.ts'
import type { Env } from './env.ts'
import { directoryOf } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import { meta } from './speaks.ts'
import { codeText, mayText, mint, spend, visitor } from '@yaks/identity/signin'
import { REPLIES, texts } from './operator-texts.ts'
import { phoneOf } from './phones.ts'
import { charged } from '@yaks/billing/text-spend'
import { refuse, rejected } from '@yaks/tools/arguments'
import { status } from '@yaks/graph/errors'
import type { Arrival } from '@yaks/identity/signin'
import type { Meta } from '@yaks/store/meta'

let claim = async (
  store: Meta,
  secret: string,
  number: string,
  code: string,
  contact: Arrival,
) => {
  try {
    return await spend(store, secret, number, code, contact)
  } catch (error) {
    let http = status(error)
    if (http < 500) throw rejected(http, (error as Error).message)
    throw error
  }
}

export type PhoneProof = { pending: true; number: string; message: string }

export let provePhone = async (
  env: Env,
  person: string,
  space: Space,
  number: string,
  agreed: boolean,
  code = '',
  source?: string,
): Promise<PhoneProof | null> => {
  let [phone] = texts(person, number, agreed)
  let address = (phone.phone as { number: string }).number
  let dir = directoryOf(env.STORE)
  // Another account's number gets the same code as any other; the directory
  // says it is taken only once the code proves it (signin-graph `consent`).
  if (await dir.phoneAt(person) == address) {
    await consentPhone(env, person, space, address, source)
    return null
  }
  let secret = env.SESSION_SECRET
  if (!secret) throw new Error('Phone verification has no session secret')
  let store = meta(env)
  let contact = { person, space: space.eid, source }
  if (code) {
    let arrived = /^\d{6}$/.test(code)
      ? await claim(store, secret, address, code, contact)
      : null
    if (!arrived) {
      throw refuse(
        'arguments',
        'That code does not match, expired, or has no guesses left. Check it or request a new code.',
      )
    }
    if (arrived.contact) await welcome(env, space, address, person)
    return null
  }
  let from = await visitor(secret, person)
  if (!await mayText(store, from)) {
    throw refuse(
      'limit',
      'You have requested five text codes this hour. Use one already sent or try later.',
    )
  }
  let digits = await mint(store, secret, address, from, {
    person,
    space: space.eid,
  })
  if (!digits) {
    throw refuse(
      'limit',
      'That number has had three codes this hour. Use one already sent or try later.',
    )
  }
  await charged(ledger(env), space, await phoneOf(env), person).send({
    to: address,
    text: codeText(digits),
  })
  return {
    pending: true,
    number: address,
    message:
      'We texted a six-digit code. Enter it below and save again to confirm your mobile number.',
  }
}

let welcome = async (
  env: Env,
  space: Space,
  number: string,
  person: string,
) =>
  await charged(ledger(env), space, await phoneOf(env), person).send({
    to: number,
    text: REPLIES.welcome,
  })

/** An existing holder can agree again without proving the number anew. */
export let consentPhone = async (
  env: Env,
  person: string,
  space: Space,
  number: string,
  source?: string,
) => {
  let dir = directoryOf(env.STORE)
  let arrived = await claim(meta(env), env.SESSION_SECRET!, number, '', {
    person,
    space: space.eid,
    source,
  })
  if (!arrived) {
    throw refuse('conflict', 'Your mobile number changed. Try again.')
  }
  if (arrived.contact) await welcome(env, space, number, person)
  return dir.texting(person)
}
