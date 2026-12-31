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

// Only fixed numeric metrics belong in Workers Logs, not source, registry URLs,
// dependency names or response text. A slow answer can outlive the preview
// waiting for it, so report here rather than at the calling preview.
let SLOW = 30_000
let PHASES = new Set([
  'container',
  'start',
  'package',
  'install',
  'registry',
  'shelf',
  'package_modules',
  'pack',
  'request',
  'parse',
  'serialize',
  'worker',
  'carried',
  'used',
  'groups',
  'cache',
  'pages',
  'total',
])
let phases = (response: Response) =>
  Object.fromEntries(
    [...(response.headers.get('server-timing') ?? '').matchAll(
      /(?:^|,\s*)compiler_(\w+);dur=(\d+(?:\.\d+)?)(?=[,;]|$)/g,
    )].filter(([, name, ms]) => PHASES.has(name) && Number.isFinite(Number(ms)))
      .map(([, name, ms]) => [name, Number(ms)]),
  )

type Slow = {
  status: number
  call: number
  retry?: number
  stages: Record<string, number>
}

export let forwarded = async (
  req: Request,
  send: (req: Request, retry: boolean) => Promise<Response>,
  {
    now = Date.now,
    slow = (details) => console.log('slow compiler job', details),
  }: {
    now?: () => number
    slow?: (details: Slow) => void
  } = {},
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
  let began = now()
  let answered = (response: Response, again?: number) => {
    let ended = now()
    let call = ended - (again ?? began)
    let retry = again == null ? undefined : again - began
    if (ended - began >= SLOW) {
      slow({ status: response.status, call, retry, stages: phases(response) })
    }
    return timed(response, { ...retry == null ? {} : { retry }, call })
  }
  try {
    let answer = await sent(false)
    if (
      answer.status != REPLACED && answer.status != KILLED &&
      !await disconnected(answer)
    ) return answered(answer)
    await answer.body?.cancel()
  } catch (e) {
    if (!retryable(e)) throw e
  }
  let again = now()
  let answer = await sent(true)
  return answered(answer, again)
}
