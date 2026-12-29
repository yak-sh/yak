// Proving a new number, shared by settings and conversation contacts.
// Existing holders keep their number; only a texted code can replace it.
import { status } from '@yaks/graph/errors'
import { agreeing } from '@yaks/phone/consent-rows'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space, Texting } from '@yaks/platform/directory-types'
import type { Meta } from '@yaks/store/meta'
import { refuse, rejected } from '@yaks/tools/arguments'
import { CONSENT } from './consent.ts'
import { type Arrival, codeText, mayText, mint, spend } from './signin.ts'
import { visitor } from '@yaks/workerd/rate'
import { sendPlatformText, type TextCopy } from './sent-text.ts'
import type { Receipt } from '@yaks/phone'

let texts = agreeing(CONSENT)

/** What a host lends the proof of a number. */
export type ProofHost = {
  directory: Pick<Directory, 'phoneAt' | 'texting'>
  meta: Meta
  secret?: string
  /** what someone who just agreed is texted */
  welcome: string
  /** text a number for a person, paid from the space's budget */
  send: (
    space: Space,
    person: string,
    to: string,
    text: string,
  ) => Promise<Receipt>
}

let tell = (
  host: ProofHost,
  space: Space,
  person: string,
  to: string,
  text: string,
  redact?: TextCopy,
) =>
  sendPlatformText(
    host.meta,
    (message) => host.send(space, person, message.to, message.text),
    { to, text },
    redact,
  )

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

/** A number waiting on the code texted to it. */
export type PhoneProof = { pending: true; number: string; message: string }

export let provePhone = async (
  host: ProofHost,
  person: string,
  space: Space,
  number: string,
  agreed: boolean,
  code = '',
  source?: string,
): Promise<PhoneProof | null> => {
  let [phone] = texts(person, number, agreed)
  let address = (phone.phone as { number: string }).number
  // Another account's number gets the same code as any other; the directory
  // says it is taken only once the code proves it (signin-graph `consent`).
  if (await host.directory.phoneAt(person) == address) {
    await consentPhone(host, person, space, address, source)
    return null
  }
  let secret = host.secret
  if (!secret) throw new Error('Phone verification has no session secret')
  let store = host.meta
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
    if (arrived.contact) await tell(host, space, person, address, host.welcome)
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
  await tell(host, space, person, address, codeText(digits), 'contact code')
  return {
    pending: true,
    number: address,
    message:
      'We texted a six-digit code. Enter it below and save again to confirm your mobile number.',
  }
}

/** An existing holder can agree again without proving the number anew. */
export let consentPhone = async (
  host: ProofHost,
  person: string,
  space: Space,
  number: string,
  source?: string,
): Promise<Texting | null> => {
  let arrived = await claim(host.meta, host.secret!, number, '', {
    person,
    space: space.eid,
    source,
  })
  if (!arrived) {
    throw refuse('conflict', 'Your mobile number changed. Try again.')
  }
  if (arrived.contact) await tell(host, space, person, number, host.welcome)
  return host.directory.texting(person)
}
