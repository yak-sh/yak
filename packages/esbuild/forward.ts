// The service binding carries a complete compiler job from the kernel, and
// its answer goes back as it came. If the compiler stopped or was killed,
// replay the same job on another container before returning a failure. This
// gives the compile a fresh process and memory without publishing twice.
import { timed } from './timing.ts'
import { KILLED, REPLACED } from './container.ts'

let retryable = (e: unknown) => (e as { retryable?: boolean })?.retryable

// A Compiler still on the previous deployment answers a lost connection this
// way. Native containers use REPLACED.
let disconnected = async (response: Response): Promise<boolean> =>
  response.status == 500 &&
  await response.clone().text() == 'Container suddenly disconnected, try again'

export let forwarded = async (
  req: Request,
  send: (req: Request, retry: boolean) => Promise<Response>,
): Promise<Response> => {
  if (req.method != 'POST') {
    return new Response('POST a compiler job', { status: 405 })
  }
  if (req.headers.get('x-yak-compiler-job') != '1') {
    return new Response('unsupported compiler job protocol', { status: 400 })
  }
  let job = await req.text()
  let sent = (retry: boolean) =>
    send(
      new Request('http://compiler/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: job,
      }),
      retry,
    )
  // `call` spans a send to its answer's headers, the compiler object's own
  // wake included, which the container's `container` cannot see.
  let began = Date.now()
  try {
    let answer = await sent(false)
    if (
      answer.status != REPLACED && answer.status != KILLED &&
      !await disconnected(answer)
    ) return timed(answer, { call: Date.now() - began })
    await answer.body?.cancel()
  } catch (e) {
    if (!retryable(e)) throw e
  }
  let again = Date.now()
  let answer = await sent(true)
  return timed(answer, { retry: again - began, call: Date.now() - again })
}
