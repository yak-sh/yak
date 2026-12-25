// What every call to Resend's API shares: its root, the code and message of a
// refusal, which callers keep apart because a body can echo a private letter
// or credential, and one request over @yaks/outside.
import {
  AttemptFailure,
  call,
  CallFailed,
  type Options,
  type Replay,
} from '@yaks/outside'
import { passing } from '@yaks/outside/http'

/** The HTTP boundary a host supplies in place of `fetch`. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** The HTTP boundary, who hears how Resend fares, and the clock a retry waits
 * on, from the host. */
export type Door = { fetch?: Fetch } & Pick<Options, 'observe' | 'clock'>

/** The API root, `https://api.resend.com` unless `base` names another. */
export let root = (base?: string): string =>
  (base ?? 'https://api.resend.com').replace(/\/+$/, '')

/** Resend's error body, `{name, message}`, or empty strings where it has
 * none. `name` is only ever Resend's snake_case code. */
export let said = (
  response: Response,
): Promise<{ name: string; message: string }> =>
  response.ok ? Promise.resolve({ name: '', message: '' }) : response.json()
    .then(
      (body: unknown) => {
        let { name, message } = (body ?? {}) as Record<string, unknown>
        return {
          name: typeof name == 'string' && /^[a-z_]+$/.test(name) ? name : '',
          message: typeof message == 'string' ? message : '',
        }
      },
      () => ({ name: '', message: '' }),
    )

/** What Resend answered: the body `read` took of a success, or why not.
 * `counted` marks a failure of Resend's own that an observer was told of. */
export type Answer<T> = {
  status: number
  body?: T
  said: { name: string; message: string }
  counted: boolean
}

/** Ask Resend. A request that may be repeated is sent up to three times while
 * Resend fails on its side (a 5xx, a 429) or does not answer: it answers a
 * lone 500 now and then, which the next try does not (028b3ad5). Any answer
 * comes back, the last failing one too; none at all throws `CallFailed`. */
export let ask = async <T>(
  { name, replay, timeout = 15_000 }: {
    name: string
    replay: Replay
    timeout?: number
  },
  url: string,
  init: RequestInit,
  read: (response: Response) => Promise<T>,
  { fetch: go = fetch, observe, clock }: Door,
): Promise<Answer<T>> => {
  let last: Answer<T> | undefined
  try {
    return await call(
      {
        service: 'resend',
        name,
        replay,
        attempts: 3,
        attemptTimeout: timeout,
        transient: ({ error }) => !(error instanceof SyntaxError),
        retryDelay: (_, retry) => 500 * 2 ** (retry - 1),
      },
      async (signal) => {
        let r = await go(url, { ...init, redirect: 'manual', signal })
        let answer: Answer<T> = {
          status: r.status,
          said: await said(r),
          ...r.ok ? { body: await read(r) } : {},
          counted: false,
        }
        if (!passing(r.status)) return answer
        throw new AttemptFailure({ response: last = answer })
      },
      { observe, clock },
    )
  } catch (error) {
    if (error instanceof CallFailed && last && error.raw === last) {
      return { ...last, counted: error.counted }
    }
    throw error
  }
}
