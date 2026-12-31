/**
 * A key its owner approves on the service's own site, with nothing to copy.
 * The service is asked for a request and answers the page to send the person
 * to; once they approve there, the key is collected with a verifier that never
 * left us (PKCE). `integration.key_request` says where a service does this and
 * what it calls each part, so another one is data.
 *
 * @module
 */
import { pkce } from '@yaks/oauth'
import { sentOnce } from '@yaks/outside/http'
import { CallError } from '@yaks/tools/errors'
import type { Ctx } from './connections.ts'
import { type Integration, watched } from './integrations.ts'

/** Where a service takes a request for a key, and what it calls each part. */
export type KeyRequest = {
  /** the address a request is posted to */
  request: string
  /** what it is sent: `$app`, `$challenge` and `$return` stand for ours */
  body: Record<string, unknown>
  /** the field of its answer holding the page a person approves on */
  page: string
  /** the field naming the request, there and on the person's return */
  token: string
  /** the address an approved key is collected at */
  collect: string
  /** the field of that call the verifier goes in */
  verifier: string
  /** the field of its answer each of the integration's fields is */
  keys: Record<string, string>
}

type Answer = Record<string, unknown>

// How long a request is held for its return.
let LASTS = 30 * 60_000

let post = async (
  c: Ctx,
  i: Integration,
  url: string,
  body: unknown,
): Promise<Answer> => {
  let res = await sentOnce('key request', c.fetch, watched(c.observed, url))(
    url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    },
  )
  let said = await res.json().catch(() => ({})) as Answer
  if (res.ok) return said
  throw new CallError(
    'rejected',
    `${i.title ?? i.name} could not take the request just now. Try again ` +
      'later, or paste a key.',
  )
}

/** Ask the service of `i` for a key, for `app` by name: the page the person
 * approves it on, and the attempt to hold until they return. */
export let requestKey = async (
  c: Ctx,
  i: Integration,
  app: string,
): Promise<{
  url: string
  attempt: { state: string; until: number; verifier: string }
}> => {
  let at = i.key_request
  if (!at || !c.redirect) throw new Error(`${i.name} takes no key request`)
  let { verifier, challenge } = await pkce()
  let ours: Record<string, string> = {
    $app: app,
    $challenge: challenge,
    $return: c.redirect,
  }
  let said = await post(
    c,
    i,
    at.request,
    Object.fromEntries(
      Object.entries(at.body).map(([k, v]) => [k, ours[String(v)] ?? v]),
    ),
  )
  let url = said[at.page], state = said[at.token]
  if (
    typeof url != 'string' || typeof state != 'string' ||
    !url.startsWith('https://')
  ) throw new Error(`${i.name} answered a key request with no page`)
  let until = (c.now?.() ?? Date.now()) + LASTS
  return { url, attempt: { state, until, verifier } }
}

/** The key of an approved request, by the integration's own field names. */
export let collectKey = async (
  c: Ctx,
  i: Integration,
  { state, verifier }: { state: string; verifier: string },
): Promise<Record<string, string>> => {
  let at = i.key_request
  if (!at) throw new Error(`${i.name} takes no key request`)
  let said = await post(c, i, at.collect, {
    [at.token]: state,
    [at.verifier]: verifier,
  })
  return Object.fromEntries(
    Object.entries(at.keys).map(([field, name]) => {
      let value = said[name]
      if (typeof value != 'string' || !value) {
        throw new CallError(
          'rejected',
          `${i.title ?? i.name} has not approved the key.`,
        )
      }
      return [field, value]
    }),
  )
}
