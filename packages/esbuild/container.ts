import { timed } from './timing.ts'
import { sha256 } from './sha256.ts'

/** The job can be retried on a different container. */
export let REPLACED = 503
/** The runtime observed the container exit after a SIGKILL. */
export let KILLED = 507
/** The container knows no such job: its image is older than the host
 * asking, as while a deploy rolls containers out after the host. */
export let UNKNOWN = 501
/** The header a pack's answer names its packer in (./file.ts `PACKER`): a
 * container a deploy has not reached yet packs by the rules before, and its
 * answer is kept by nobody whose packer differs. */
export let PACKED_BY = 'x-yak-packer'

/** The header an answer names the SHA-256 of its body in ({@link sealed}). */
export let DIGEST = 'x-yak-digest'

/** The answer, its body's SHA-256 beside it. Bytes between the container and
 * its caller have arrived with 32 of them moved elsewhere in the body (bug
 * 7d531594): still JSON, now a worker that fails to load. The caller checks
 * what arrived ({@link opened}). */
export let sealed = async (answer: Response): Promise<Response> => {
  let bytes = new Uint8Array(await answer.arrayBuffer())
  let headers = new Headers(answer.headers)
  headers.set(DIGEST, await sha256(bytes))
  return new Response(bytes, {
    status: answer.status,
    statusText: answer.statusText,
    headers,
  })
}

/** What an answer {@link sealed} holds, or null when it arrived otherwise. An
 * answer with no seal, from a container older than seals, is taken as it
 * came. */
export let opened = async (
  answer: Response,
): Promise<Uint8Array<ArrayBuffer> | null> => {
  let bytes = new Uint8Array(await answer.arrayBuffer())
  let seal = answer.headers.get(DIGEST)
  return !seal || seal == await sha256(bytes) ? bytes : null
}
let WARM = 120_000
let PORT = 8080
let READY = 20_000
let POLL = 300
// What the runtime says while it has no instance to give, as in the seconds
// after a deploy replaces the last container (bug ad2532ee).
let NO_INSTANCE = 'There is no container instance that can be provided'

/** Where the container reaches its shelf (./shelf.ts): a name no DNS
 * answers, which the host intercepts. */
export let SHELF = 'shelf.compiler'

type Door = { fetch(request: Request): Promise<Response> }

/** The native container operations the compiler needs. */
export type Container = {
  readonly running: boolean
  start(
    options: { enableInternet: boolean; env?: Record<string, string> },
  ): void
  setInactivityTimeout(ms: number): Promise<void>
  getTcpPort(port: number): Door
  interceptOutboundHttp(host: string, door: Door): Promise<void>
  monitor(): Promise<void>
}

let pause = (ms: number): Promise<void> =>
  new Promise<void>((done) => setTimeout(done, ms))
let message = (e: unknown) => e instanceof Error ? e.message : String(e)

let exitCode = async (container: Container) => {
  try {
    await container.monitor()
  } catch (error) {
    return typeof error == 'number'
      ? error
      : (error as { exitCode?: number } | null)?.exitCode
  }
}

// An exit lookup is useful only after a broken request and a stopped
// container. Monitoring a running container pins its Durable Object.
let failure = async (container: Container, error: unknown) => {
  if (!container.running && await exitCode(container) == 137) {
    return new Response(
      `the compiler's container was killed: ${message(error)}`,
      {
        status: KILLED,
      },
    )
  }
  return new Response(message(error), { status: REPLACED })
}

/** Keep the compiler warm with the runtime's idle timeout. Only a caller
 * starting or using the compiler holds its Durable Object awake. A `shelf`
 * answers what the container keeps beyond its life, at {@link SHELF}. Its
 * `warm` starts the container without a job, for a caller that knows one is
 * coming: a job sent while it starts waits for the same start. While the
 * runtime has no instance to give, `warm` asks again; a job is refused at once,
 * since its sender has another container to try (./forward.ts). */
export let compiler = (
  container: Container,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = pause,
  shelf?: Door,
): ((request: Request) => Promise<Response>) & {
  warm: () => Promise<void>
} => {
  let prepared = false
  let opening: Promise<number | undefined> | undefined

  let port = () => container.getTcpPort(PORT)
  let listening = async () => {
    let until = now() + READY
    let running = container.running
    for (;;) {
      try {
        // Any HTTP response confirms the port is ready. The compiler only
        // accepts POST, so this probe never starts a job.
        let response = await port().fetch(
          new Request('http://compiler/', {
            method: 'HEAD',
            signal: AbortSignal.timeout(POLL * 3),
          }),
        )
        await response.body?.cancel()
        return
      } catch (error) {
        // Allocation can still be pending on the first probe. Once we saw
        // the container running, an exit ends this startup attempt.
        let alive = container.running
        if ((running && !alive) || now() >= until) throw error
        running = alive
        await wait(POLL)
      }
    }
  }
  let open = async () => {
    let cold = !container.running
    // An intercept lasts as long as the container, and is set before it
    // starts so its first request finds it.
    // A container whose shelf could not be reached compiles without it.
    if (shelf) {
      await container.interceptOutboundHttp(SHELF, shelf).catch((error) =>
        console.error(`the compiler's shelf is out of reach: ${message(error)}`)
      )
    }
    if (cold) {
      container.start({
        enableInternet: true,
        ...shelf ? { env: { SHELF: `http://${SHELF}` } } : {},
      })
    }
    await container.setInactivityTimeout(WARM)
    await listening()
    prepared = true
    return cold ? now() : undefined
  }
  let ready = () => {
    if (opening) return opening
    if (prepared && container.running) return
    return opening = open().finally(() => opening = undefined)
  }

  let compile = async (request: Request): Promise<Response> => {
    let began = now()
    let started, answer
    try {
      started = await ready()
      answer = await port().fetch(request)
    } catch (error) {
      prepared = false
      if (request.signal.aborted) throw error
      return await failure(container, error)
    }
    // A previous compiler image used 507 for a subprocess exit too. A
    // container that returned an HTTP response survived the interruption.
    if (answer.status == KILLED) {
      answer = new Response(answer.body, {
        status: REPLACED,
        headers: answer.headers,
      })
    }
    return timed(answer, {
      container: now() - began,
      ...started == null ? {} : { start: Math.max(0, started - began) },
    })
  }
  let warm = async (): Promise<void> => {
    let until = now() + READY
    for (;;) {
      try {
        await ready()
        return
      } catch (error) {
        prepared = false
        if (!message(error).includes(NO_INSTANCE) || now() >= until) throw error
        await wait(POLL)
      }
    }
  }
  return Object.assign(compile, { warm })
}
