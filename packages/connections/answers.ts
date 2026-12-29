// What a connection's service last said of its credential, and how the
// connection stands for it. Every call through a connection leaves a mark on
// it: `answered` once the service takes the credential, `refused{reason}` once
// it turns it away (a 401 or 403, or a grant it would not refresh). A call that
// says the same as the mark already there writes nothing, so a connection in
// steady use costs no writes. How a connection stands is computed from those
// marks and the credential it holds, never kept:
//
// - connected: a call through it worked.
// - connecting: it holds a credential its integration's check is about to
//   try, as one does after each new key or sign-in (./given.ts).
// - untried: it holds a credential nothing has called through yet, and its
//   integration has no check to try it with.
// - unconnected: it holds no credential, or the service refused the one it
//   holds, with the service's reason.
//
// Whether it holds a credential is whether its secret has a value: an ask
// for one is a connection whose secret names where it will be kept and holds
// nothing yet.

import type { Bundle, Comp } from '@yaks/graph'
import { ANSWERED, REFUSED } from './identity.ts'

let SECRET = 'secret'
import type { Integration } from './integrations.ts'
import { fieldsOf, namesOf } from './field.ts'

/** How a connection stands with its service, and the service's reason where
 * it refused it. */
export type Standing = {
  state: 'connected' | 'connecting' | 'untried' | 'unconnected'
  reason: string
}

/** Whether a person connects it by pasting a key rather than signing in:
 * one with no token endpoint and no broker to sign in through. */
export let keyed = (i: Pick<Integration, 'token' | 'broker'>): boolean =>
  !i.token && !i.broker

/** Every name a link's `binding` gives its app through an integration: the
 * binding, or one for each field of a key of several. */
export let boundNames = (binding: string, i?: Integration): string[] =>
  Object.values(
    namesOf(
      binding,
      fieldsOf(i && keyed(i) ? i : undefined).map((f) => f.name),
    ),
  )

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

/**
 * The call that tells whether an integration's credential works: its own
 * `check`, else a GET of its `userinfo`, which a sign-in already calls with
 * the same token. None where it names neither.
 *
 * ```ts
 * import { probeOf } from './answers.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(probeOf({ check: 'HEAD https://api.example.com/me' }), {
 *   method: 'HEAD',
 *   url: 'https://api.example.com/me',
 * })
 * equal(probeOf({ userinfo: 'https://api.example.com/me' })?.method, 'GET')
 * equal(probeOf({}), undefined)
 * ```
 */
export let probeOf = (
  i: Pick<Integration, 'check' | 'userinfo'> | undefined,
): { method: string; url: string } | undefined => {
  if (i?.check) {
    let [method, url] = i.check.split(' ')
    return { method, url }
  }
  return i?.userinfo ? { method: 'GET', url: i.userinfo } : undefined
}

/**
 * Whether a connection holds a credential: its secret has a value. Read with
 * the connection's `secret`, which a query keeps to these with `.secret.value`
 * and to the asks with `!secret.value`.
 *
 * ```ts
 * import { holds } from './answers.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(holds({ entity: { eid: 'c' }, secret: { value: '[set]' } }), true)
 * equal(holds({ entity: { eid: 'c' }, secret: { name: 'connection:c' } }), false)
 * equal(holds(undefined), false)
 * ```
 */
export let holds = (b: Bundle | undefined): boolean => !!comp(b, SECRET).value

/**
 * How a connection stands, from the credential it holds and the marks its
 * calls left.
 *
 * ```ts
 * import { standing } from './answers.ts'
 * import { equal } from '@yaks/testing'
 *
 * let held = (more = {}) => ({
 *   entity: { eid: 'c' },
 *   connection: { integration: 'example' },
 *   secret: { name: 'connection:c', value: '[set]' },
 *   ...more,
 * })
 * let checked = { userinfo: 'https://api.example.com/me' }
 *
 * equal(standing(held({ answered: {} })).state, 'connected')
 * equal(standing(held(), checked).state, 'connecting')
 * equal(standing(held(), {}).state, 'untried')
 * equal(standing(held({ refused: { reason: 'Token revoked.' } })), {
 *   state: 'unconnected',
 *   reason: 'Token revoked.',
 * })
 * equal(
 *   standing(held({ secret: { name: 'connection:c' } })).state,
 *   'unconnected',
 * )
 * ```
 */
export let standing = (
  b: Bundle,
  i?: Pick<Integration, 'check' | 'userinfo'>,
): Standing => {
  let reason = String(comp(b, REFUSED).reason ?? '')
  let stands = (state: Standing['state']) => ({ state, reason })
  if (!holds(b)) return { state: 'unconnected', reason: '' }
  if (b[REFUSED]) return stands('unconnected')
  if (b[ANSWERED]) return stands('connected')
  return stands(probeOf(i) ? 'connecting' : 'untried')
}

/**
 * What a service said when it refused a credential, from its answer's body:
 * the OAuth `error_description`, an `error.message` or a `message`, else its
 * status line.
 *
 * ```ts
 * import { reasonOf } from './answers.ts'
 * import { equal } from '@yaks/testing'
 *
 * let said = (body: string, status = 401) =>
 *   reasonOf(new Response(body, { status, statusText: 'Unauthorized' }))
 *
 * equal(
 *   await said('{"error":{"message":"Invalid Credentials","code":401}}'),
 *   'Invalid Credentials',
 * )
 * equal(
 *   await said('{"error":"invalid_token","error_description":"Expired."}'),
 *   'Expired.',
 * )
 * equal(await said('{"message":"Bad token"}'), 'Bad token')
 * equal(await said('<html>nope</html>'), '401 Unauthorized')
 * ```
 */
export let reasonOf = async (res: Response): Promise<string> => {
  let line = `${res.status} ${res.statusText}`.trim()
  let body = await res.text().catch(() => '')
  try {
    let said = JSON.parse(body)
    let words = said?.error_description ?? said?.error?.message ??
      said?.message ?? said?.detail ??
      (typeof said?.error == 'string' ? said.error : undefined)
    return typeof words == 'string' && words.trim()
      ? words.trim().slice(0, 300)
      : line
  } catch {
    return line
  }
}

/** Whether an answer refuses the credential it was sent with. A `check` is the
 * same call every time, so a 400 to it is the credential's too: Porkbun
 * answers one to a key it does not know. */
export let refusesKey = (status: number, check = false): boolean =>
  status == 401 || status == 403 || check && status == 400

/** The marks a connection takes for what its service just said: none where
 * it already wears that mark, or where the answer says nothing of the
 * credential (a 404, a 500). `res` is read from a clone, so the caller still
 * has its body. */
export let marksFor = async (
  b: Bundle,
  res: Response,
  check = false,
): Promise<Bundle | undefined> => {
  if (res.status < 400) {
    return b[ANSWERED] && !b[REFUSED]
      ? undefined
      : { entity: b.entity, [ANSWERED]: {}, [REFUSED]: null }
  }
  if (!refusesKey(res.status, check)) return undefined
  let reason = await reasonOf(res.clone())
  return refusedFor(b, reason)
}

/** The marks a connection takes when its service refuses its credential for
 * `reason`: none where it already wears that refusal. */
export let refusedFor = (b: Bundle, reason: string): Bundle | undefined =>
  b[REFUSED] && comp(b, REFUSED).reason == reason && !b[ANSWERED]
    ? undefined
    : { entity: b.entity, [REFUSED]: { reason }, [ANSWERED]: null }
