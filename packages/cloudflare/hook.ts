// What Workers Builds answers a POST to a deploy hook, read once for every
// place that asks, such as yaks.app's rebuild of a failed build and the box's
// deploy catch-up (@yaks/admin). The hook starts no build
// while one of the branch is queued or initializing: it answers 200,
// `success`, `already_exists`, and the pending build is the one that deploys.
// That answer started nothing, so no place counts it as a start.

import { AttemptFailure, call, CallFailed, type Options } from '@yaks/outside'

type Answer = {
  success?: boolean
  errors?: { message?: string }[]
  result?: { already_exists?: boolean; build_uuid?: string; status?: string }
}

/** What the deploy hook says when a build of main is already queued or
 * running: the head's build exists and is only slow. */
export let PENDING = 'a pending build of main already exists'

/** What a deploy hook answered: whether it started a build, the build it
 * started, and in words. */
export type Hooked = { started: boolean; said: string; build?: string }

/// hooked(200, { success: true, result: { build_uuid: 'aa194fb5-5e63', status: 'queued' } }) -> { started: true, said: 'build aa194fb5 queued', build: 'aa194fb5-5e63' }
/// hooked(200, { success: true, result: { already_exists: true } }) -> { started: false, said: PENDING }
/// hooked(404, { success: false, errors: [{ message: 'Not found' }] }) -> { started: false, said: 'refused 404: Not found' }
/// hooked(200, null) -> { started: false, said: 'refused 200' }
/** Read Workers Builds' answer to a deploy hook. */
export let hooked = (status: number, body: unknown): Hooked => {
  let a = (body && typeof body == 'object' ? body : {}) as Answer
  let why = a.errors?.map((e) => e.message).filter(Boolean).join('; ')
  return status >= 300 || !a.success
    ? { started: false, said: `refused ${status}${why ? `: ${why}` : ''}` }
    : a.result?.already_exists
    ? { started: false, said: PENDING }
    : {
      started: true,
      said: `build ${a.result?.build_uuid?.slice(0, 8) ?? '(no id)'} ${
        a.result?.status ?? 'started'
      }`,
      build: a.result?.build_uuid,
    }
}

/** POST the deploy hook at `url`, and read its answer. It is sent once: a
 * build it started before its answer was lost may already be running, and the
 * hook would start another. One that cannot be reached throws, and what it
 * throws can carry the URL, which is the hook's credential. */
export let pressed = async (
  url: string,
  { fetch: go = fetch, timeout, ...options }:
    & Pick<Options, 'signal' | 'observe'>
    & { fetch?: typeof fetch; timeout?: number } = {},
): Promise<Hooked> => {
  let read = async (r: Response) =>
    hooked(r.status, await r.json().catch(() => null))
  try {
    return await call(
      {
        service: 'cloudflare',
        name: 'deploy hook',
        attemptTimeout: timeout,
        transient: () => true,
      },
      async (signal) => {
        let r = await go(url, { method: 'POST', signal })
        if (r.status >= 500) throw new AttemptFailure({ response: r })
        return await read(r)
      },
      options,
    )
  } catch (e) {
    if (e instanceof CallFailed && e.raw instanceof Response) {
      return await read(e.raw)
    }
    throw e
  }
}
