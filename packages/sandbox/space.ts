// The Cloudflare sandboxes of the space a machine is linked to, as a provider
// on that machine: ./cloudflare.ts over a namespace whose every call is one
// request to yaks.app. The machine holds its link's token and nothing else.
// The door's half is here too (`answered`), so the two agree on the calls.
import { type Clock, sleep, system } from '@yaks/fp'
import { unbase64 } from '@yaks/machine'
import { CallError } from '@yaks/tools/errors'
import {
  type Box,
  cloudflareProvider,
  CWD,
  type Sandboxes,
} from './cloudflare.ts'
import {
  exportPath,
  type Prepare,
  type SandboxProvider,
  SandboxReleased,
} from './provider.ts'

/** Where the door is, on the platform's own address. */
export let DOOR = '/api/machine/sandbox'
/** The header a machine sends its link's token in. */
export let LINK = 'x-yak-link'

// What a machine may ask of a container.
let CALLS = [
  'getState',
  'exec',
  'startProcess',
  'getProcess',
  'killProcess',
  'getProcessLogs',
  'mkdir',
  'writeFile',
  'readFile',
] as const
type Call = typeof CALLS[number]

/** Everything the door is asked for: a container's calls, `destroy`, which
 * keeps its files and stops it, and `restore`, which lets it run again. */
export type Ask = Call | 'destroy' | 'restore'

/** Whether `name` is something the door is asked for. */
export let asks = (name: string): name is Ask =>
  name == 'destroy' || name == 'restore' || CALLS.includes(name as Call)

/** Run one of a container's calls for the machine that asked. The data of its
 * answer alone goes back: the SDK's process objects carry methods as well. */
export let answered = async (
  box: Box,
  call: Call,
  args: unknown[],
): Promise<unknown> => {
  // Called on the box itself: a Durable Object stub sends any property read off
  // a method, `apply` among them, as a call of its own.
  let calls = box as unknown as Record<
    Call,
    (...args: unknown[]) => Promise<unknown>
  >
  let said = await calls[call](...args) as Record<string, unknown> | null
  if (call == 'getState') return { status: said?.status }
  if (call == 'startProcess') return { id: said?.id, pid: said?.pid }
  if (call == 'getProcess') {
    return said &&
      { pid: said.pid, status: said.status, exitCode: said.exitCode }
  }
  if (call == 'getProcessLogs') {
    return { stdout: said?.stdout, stderr: said?.stderr }
  }
  if (call == 'readFile') return { content: said?.content }
  if (call == 'exec') {
    let { stdout, stderr, exitCode } = said!
    return { stdout, stderr, exitCode }
  }
  return null
}

/** How a machine reaches its space. */
export type SpaceOptions = {
  /** the link's token, as `do=link` at /api/machine answered it */
  link?: string
  /** the platform's address, https://yaks.app by default */
  url?: string
  prepare?: Prepare
  fetch?: typeof fetch
  clock?: Clock
}

// The object was moved under the call, or the call never got there. The
// provider asks whether a process started before it starts it again.
class Unreached extends Error {}
// The sandbox is still saving its files, and answers how that ends when asked.
class Saving extends Unreached {}

let WAITS = [500, 1000, 2000, 4000, 8000]
// The longest command, a wait for a free container and its start.
let PATIENCE = 8 * 60_000

// JSON has no undefined: an argument left out would arrive as null, which the
// SDK's defaults don't cover.
let given = (args: unknown[]) =>
  args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1)

let asking = (options: SpaceOptions) => {
  let send = options.fetch ?? fetch
  let asked = async (
    id: string,
    ask: Ask,
    args: unknown[] = [],
  ): Promise<unknown> => {
    // Read at each call, so a new token works without a restart.
    let link = options.link
    if (!link) {
      throw new CallError(
        'link',
        'This machine holds no link to a space. Its owner links it with ' +
          'yak machine link <space>, which keeps the token in its vault.',
      )
    }
    let to = new URL(DOOR, options.url ?? 'https://yaks.app')
    to.searchParams.set('id', id)
    to.searchParams.set('do', ask)
    let res: Response, text: string
    try {
      res = await send(to, {
        method: 'POST',
        headers: { [LINK]: link, 'content-type': 'application/json' },
        body: JSON.stringify(given(args)),
        redirect: 'error',
        signal: AbortSignal.timeout(PATIENCE),
      })
      text = await res.text()
    } catch (cause) {
      throw new Unreached(`${to.host} did not answer: ${cause}`, { cause })
    }
    let said: {
      value?: unknown
      error?: {
        code: string
        message: string
        saving?: boolean
        restoring?: boolean
      }
    }
    try {
      said = JSON.parse(text)
    } catch {
      throw new Unreached(`${to.host} answered ${res.status} without an answer`)
    }
    if (!said.error) return said.value
    let { code, message, saving, restoring } = said.error
    // The call never ran: the door waited on the files first. So even a
    // command is sent again, for as long as the restore goes on.
    if (restoring) return await asked(id, ask, args)
    if (saving) throw new Saving(message)
    // The platform stopped waiting for the answer; the call itself may have
    // gone through.
    if (code == 'moved' || (code == 'timeout' && ask != 'exec')) {
      throw new Unreached(message)
    }
    if (code == 'released') throw new SandboxReleased(message)
    // The container's own words, which ./cloudflare.ts reads.
    if (code == 'sandbox') throw new Error(message)
    throw new CallError(code, message)
  }
  return asked
}

let namespace = (ask: ReturnType<typeof asking>): Sandboxes => ({
  idFromName: (name) => name,
  get: (name) => {
    let id = String(name)
    let box = Object.fromEntries(
      [...CALLS, 'destroy' as const].map((call) => [
        call,
        (...args: unknown[]) => ask(id, call, args),
      ]),
    ) as unknown as Box
    box.readBytes = async (path) => {
      let { content } = await box.readFile(path, { encoding: 'base64' })
      let bytes = unbase64(content) as Uint8Array<ArrayBuffer>
      return { stream: new Blob([bytes]).stream(), size: bytes.length }
    }
    return box
  },
})

/** The sandboxes of the space this machine is linked to. */
export let spaceSandboxes = (options: SpaceOptions): SandboxProvider => {
  let ask = asking(options)
  let retry = async <T>(send: () => T | Promise<T>): Promise<T> => {
    for (let wait of WAITS) {
      try {
        return await send()
      } catch (error) {
        if (!(error instanceof Unreached)) throw error
        await sleep(wait, undefined, options.clock ?? system)
      }
    }
    return await send()
  }
  let inner = cloudflareProvider(namespace(ask), {
    ephemeral: true,
    retry,
    clock: options.clock,
    // Each ask waits on the platform's side, so one follows another at once.
    trash: async (_ref, box) => {
      for (;;) {
        try {
          await box.destroy()
          return
        } catch (error) {
          if (!(error instanceof Saving)) throw error
        }
      }
    },
  })
  return {
    request: async (request) => {
      if (request.image != null) {
        throw new Error("space: the space's sandboxes run one image")
      }
      if (request.from != null && !options.prepare) {
        throw new Error('space: a commit needs a configured origin')
      }
      let lent = await inner.request!({
        id: request.id,
        ...request.address ? { address: request.address } : {},
      })
      // Wakes it, so a space that has none to lend says so here.
      await retry(() => ask(request.id, 'mkdir', [CWD, { recursive: true }]))
      if (request.from != null) {
        await options.prepare!(request, lent.workspace, CWD)
      }
      return lent
    },
    connect: inner.connect,
    dispose: inner.dispose,
    restore: async (ref) => {
      await retry(() => ask(ref.id, 'restore'))
    },
    export: (ref, paths) => inner.export(ref, paths.map(exportPath)),
  }
}

/** This provider as `sandboxes.providers` in a config names it. */
export let sandboxProvider = (
  _host: unknown,
  settings: { link?: string; url?: string },
  { prepare }: { prepare?: Prepare } = {},
): SandboxProvider =>
  spaceSandboxes({
    get link() {
      return settings.link
    },
    url: settings.url,
    prepare,
  })
