// A chat platform's web API, called the same way whatever the platform: one
// door through @yaks/outside, given where the API is and how a bot's
// credential is sent as data. An act says whether it may be sent again. What
// the platform answered, a refusal included, is the platform's own to read;
// this says only that it did not answer, and whether that is safe to ask
// again later (`Unsent`).

import { AttemptFailure, call, CallFailed, type Operation } from '@yaks/outside'
import { passing } from '@yaks/outside/http'
import { Unsent } from '@yaks/host/senders'
import type { Calling } from './mod.ts'

/** One kind of call: its name, its HTTP method (GET by default) and whether
 * it may be sent again (never by default), and how many times in all. */
export type Act = Pick<Operation, 'name' | 'replay' | 'attempts'> & {
  method?: string
}

/** What a platform answered: its HTTP status and its body as text. */
export type Got = { status: number; body: string }

/** Where a platform's web API is, and the word a credential is sent after. */
export type Service = { service: string; base: string; scheme: string }

export type Client = {
  /** Send `act` to `path`, with `json` where it carries any. A 429, a 5xx or
   * no answer at all is thrown, saying `unsent`: as `Unsent` where nothing
   * can have been done twice by asking again later, and otherwise as a
   * `CallFailed`, since the platform may have done it. */
  ask: (
    credential: string,
    act: Act,
    path: string,
    unsent: string,
    at?: Calling,
    json?: unknown,
  ) => Promise<Got>
  /** GET `path`, answering what the platform said even when it was too busy
   * to serve it. */
  read: (credential: string, path: string, at?: Calling) => Promise<Got>
}

/** Every plain read of a platform, one operation to its health. */
export let READ: Act = { name: 'read', replay: { kind: 'read' } }

// The longest a call waits between two attempts. A platform that asks for
// more is asked again by whoever keeps the work.
let PATIENCE = 5000

/** A body read as a JSON object, empty where it is none. */
/// parsed('{"id":"m1"}') -> { id: 'm1' }
/// parsed('busy') -> {}
export let parsed = <T>(body: string): T => {
  try {
    return JSON.parse(body) ?? {}
  } catch {
    return {} as T
  }
}

// How long the platform says to wait, in milliseconds: Discord in the body, to
// the fraction of a second, and any of them in the header.
let waitOf = (res: Response, body: string) => {
  let seconds = Number(
    parsed<{ retry_after?: number }>(body).retry_after ??
      res.headers.get('retry-after') ?? NaN,
  )
  return seconds >= 0 ? Math.ceil(seconds * 1000) : undefined
}

/** The client of one platform's web API.
 *
 * ```ts
 * import { client, READ } from '@yaks/chat/client'
 * import { equal } from '@yaks/testing'
 *
 * let echo = client({
 *   service: 'echo',
 *   base: 'https://echo.example',
 *   scheme: 'Bot',
 * })
 * let fetch = () => Promise.resolve(Response.json({ name: 'Kitchen' }))
 * equal(await echo.ask('token', READ, '/rooms/1', 'Echo was busy', { fetch }), {
 *   status: 200,
 *   body: '{"name":"Kitchen"}',
 * })
 * ```
 */
export let client = ({ service, base, scheme }: Service): Client => {
  let ask: Client['ask'] = async (credential, act, path, unsent, at, json) => {
    let { fetch: go = fetch, observe, clock } = at ?? {}
    let { method, ...operation } = act
    // Whether an attempt may have been taken: any that did not end in a 429.
    let taken = false
    let wait: number | undefined
    try {
      return await call(
        {
          attempts: 3,
          ...operation,
          service,
          attemptTimeout: 10_000,
          totalTimeout: 30_000,
          transient: () => true,
          retryDelay: ({ retryAfter }, retry) =>
            retryAfter == null
              ? 500 * 2 ** (retry - 1)
              : retryAfter > PATIENCE
              ? undefined
              : retryAfter,
        },
        async (signal) => {
          let before = taken
          taken = true
          wait = undefined
          let res = await go(`${base}${path}`, {
            method,
            redirect: 'manual',
            signal,
            headers: {
              authorization: `${scheme} ${credential}`,
              ...json === undefined
                ? {}
                : { 'content-type': 'application/json' },
            },
            body: json === undefined ? undefined : JSON.stringify(json),
          })
          let got = { status: res.status, body: await res.text() }
          if (got.status == 429) taken = before
          if (passing(got.status)) {
            wait = waitOf(res, got.body)
            throw new AttemptFailure({ response: got, retryAfter: wait })
          }
          return got
        },
        { observe, clock },
      )
    } catch (e) {
      if (!(e instanceof CallFailed)) throw e
      let { raw, counted } = e
      let why = `${unsent}: ${
        raw instanceof Error ? raw.message : (raw as Got).status
      }`
      let again = act.replay?.kind == 'read' || act.replay?.kind == 'idempotent'
      if (taken && !again) throw new CallFailed(raw, { counted, message: why })
      throw new Unsent(why, wait, undefined, { cause: e })
    }
  }
  return {
    ask,
    read: async (credential, path, at) => {
      try {
        return await ask(
          credential,
          READ,
          path,
          `${service} did not answer`,
          at,
        )
      } catch (e) {
        let raw = e instanceof Unsent && e.cause instanceof CallFailed
          ? e.cause.raw
          : e
        if (raw instanceof Error) throw e
        return raw as Got
      }
    },
  }
}
