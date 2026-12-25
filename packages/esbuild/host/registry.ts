// The npm registry as a host asks it, through the outside-call boundary. The
// compiler's container asks it plainly (../resolve.ts `asked`): its image holds
// this package alone, so nothing it loads may import another @yaks package.
import { AttemptFailure, call, CallFailed, type Options } from '@yaks/outside'
import { observer } from '@yaks/workerd/defects'
import { WAIT } from '../resolve.ts'

/** `url`'s answer read by `read`. The registry failing on its own side (no
 * answer, a 5xx, a 429, a body cut off) is asked again, all within `WAIT`; its
 * last answer goes to `read` for the words it fails with. A refusal, or an
 * answer `read` cannot use, is not asked again. */
export let asked = async <T>(
  get: typeof fetch,
  url: string,
  read: (response: Response) => Promise<T>,
  init: RequestInit = {},
  options: Pick<Options, 'observe' | 'clock'> = { observe: observer() },
): Promise<T> => {
  // Whether the answer's body broke off: `read` can fail over what a whole one
  // holds too, such as a damaged tarball, and that is not the registry's
  // silence.
  let broke = false
  let whole = (r: Response): Response => {
    if (!r.body) return r
    let from = r.body.getReader()
    return new Response(
      new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull: async (to) => {
          try {
            let { done, value } = await from.read()
            if (done) to.close()
            else to.enqueue(value!)
          } catch (e) {
            broke = true
            to.error(e)
          }
        },
        cancel: (why) => from.cancel(why),
      }),
      { status: r.status, headers: r.headers },
    )
  }
  try {
    return await call(
      {
        service: 'npm',
        name: 'registry',
        replay: { kind: 'read' },
        attempts: 3,
        totalTimeout: WAIT,
        transient: ({ error, response }) =>
          !!response || broke || error instanceof Unreached ||
          (error as Error)?.name == 'TimeoutError',
        retryDelay: (_, retry) => retry * 500,
      },
      async (signal) => {
        broke = false
        let r = await get(url, { ...init, signal }).catch((cause) => {
          throw new Unreached(String(cause?.message ?? cause), { cause })
        })
        if (r.status >= 500 || r.status == 429) {
          throw new AttemptFailure({
            response: r,
            cancel: () => r.body?.cancel(),
          })
        }
        return await read(whole(r))
      },
      options,
    )
  } catch (e) {
    if (!(e instanceof CallFailed)) throw e
    let { raw } = e
    if (raw instanceof Response) return await read(raw)
    if (raw instanceof Unreached) raw = raw.cause
    if ((raw as Error)?.name != 'TimeoutError') throw raw
    throw new Error(`the registry did not answer ${url} within ${WAIT / 1000}s`)
  }
}

// A request the registry never answered.
class Unreached extends Error {}
