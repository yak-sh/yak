/**
 * `@yaks/sandbox/workbench-object`: a sandbox's container behind its Durable
 * Object, made over the class @cloudflare/sandbox exports, which its Worker
 * lends (workers/yak/sandbox): the SDK imports `cloudflare:workers`, so nothing
 * here does.
 *
 * It keeps the container's files across its sleeps (@yaks/sandbox/recovery) and
 * installs `yak` on each start. A container's HTTPS to this platform and its
 * spaces goes to the kernel, which swaps its placeholder for its grant's token
 * (./workbench.ts `swapped`). Everything else leaves the container directly.
 *
 * @module
 */
import { INSTALL, WARM } from './launcher.ts'
import {
  admitted,
  type Box,
  RESTORING,
  SLEEP,
  statusRead,
  TIMEOUT,
} from './cloudflare.ts'
import {
  filesystem,
  type Head,
  recovery,
  RECOVERY_HOST,
  snapshot,
  type SnapshotManifest,
} from './recovery.ts'
import { awakeMeter } from './awake.ts'
import { moved } from '@yaks/durable-object/resets'
import { rehandshake } from '@yaks/workerd/upgrade'
import { type Clock, within } from '@yaks/fp'

/** What the object's host lends it: where the platform is served, and the way
 * a container's call reaches its kernel. */
export type Platform = {
  /** the domain the platform is served on, its spaces below it */
  apex: string
  /** carry `req` to the kernel, naming the container it came from */
  carry: (
    req: Request,
    container: string,
    kernel: Env['KERNEL'],
  ) => Promise<Response>
}

/** The sandbox Worker's bindings. */
export type Env = {
  KERNEL: {
    fetch(req: Request): Promise<Response>
    fault(message: string, container: string): Promise<void>
    /** counts seconds a linked machine's container was awake to its space */
    spent(space: string, seconds: number): Promise<void>
  }
  BLOBS: Parameters<typeof recovery>[2] & Parameters<typeof snapshot>[0]
}

type Exec = Box['exec']
type Start = Box['startProcess']

/** The longest one save or restore may take. Each moves a whole archive as it
 * packs or extracts it, so it outlasts a person's command. */
const KEEPING = 600_000

// The token used by the SDK's getSandbox({ enableDefaultSession: false })
// adapter. Here we own the object itself rather than that client adapter.
const SESSIONLESS = '__DISABLE_SESSION__'

/** What is used of the SDK's `Sandbox`. */
export type SdkSandbox = {
  ctx: {
    id: unknown
    container?: { running: boolean }
    storage: Parameters<typeof recovery>[1] & Parameters<typeof awakeMeter>[0]
  }
  env: Env
  interceptHttps: boolean
  sleepAfter: string | number
  startAndWaitForPorts(options: {
    cancellationOptions: {
      instanceGetTimeoutMS: number
      portReadyTimeoutMS: number
    }
  }): Promise<void>
  exec(...args: Parameters<Exec>): ReturnType<Exec>
  execWithSessionToken(
    command: string,
    session: string,
    options?: Parameters<Exec>[1],
  ): ReturnType<Exec>
  startProcess(
    command: string,
    options?: Parameters<Start>[1],
    session?: string,
  ): ReturnType<Start>
  readFile(path: string, options: { encoding: 'none' }): Promise<{
    content: ReadableStream<Uint8Array>
    size: number
  }>
  listProcesses(): Promise<{ status: string }[]>
  renewActivityTimeout(): void
  destroy(): Promise<void>
  onStop(...args: unknown[]): unknown
  onActivityExpired(): Promise<void>
}

type Outbound = (
  req: Request,
  env: Env,
  out: { containerId: string },
) => Promise<Response>

/** The SDK's class: `Sandbox` from @cloudflare/sandbox. */
export type Sdk = {
  new (...args: unknown[]): SdkSandbox
  prototype: SdkSandbox
  outboundByHost?: Record<string, Outbound>
}

/** What one container class differs in from another over the same object. */
export type Kind = {
  /** the class's name, as wrangler.toml binds it */
  name?: string
  /** a command of the image's own, run at each start once the kept files are
   * back, in place of installing the platform's `yak` */
  start?: string
  /** outside hosts whose signed calls go through the kernel, which swaps a
   * linked machine's sentinel for its credential */
  signs?: string[]
  /** what the deadlines of a status read, a restore and a stop run on */
  clock?: Clock
}

/** The container's class, whose hosts are the deployment's
 * (`platform.apex`). */
export let workbenchObject = (
  Base: Sdk,
  { apex, carry }: Platform,
  { name = 'Workbench', start, signs = [], clock }: Kind = {},
): Sdk => {
  class Workbench extends Base {
    override interceptHttps = true
    override sleepAfter = SLEEP
    // A member's calls are counted by the kernel as it makes them; a linked
    // machine's container is billed here ({@link bill}), since its commands
    // run on between the machine's calls.
    private meter = awakeMeter(this.ctx.storage, async (space, seconds) => {
      try {
        await this.env.KERNEL.spent(space, seconds)
      } catch (error) {
        await this.env.KERNEL.fault(
          `sandbox seconds: ${seconds} uncounted for ${space}: ${error}`,
          String(this.ctx.id),
        )
      }
    })
    private files = recovery(
      filesystem(
        {
          live: () => this.ctx.container?.running === true,
          start: async () => {
            await admitted(() =>
              super.startAndWaitForPorts({
                cancellationOptions: {
                  instanceGetTimeoutMS: 30_000,
                  portReadyTimeoutMS: 120_000,
                },
              })
            )
            await this.meter.started()
          },
          exec: (command) => this.run(command, { timeout: KEEPING }),
          // The yak launcher, kept with the files, is installed again on each
          // start in case the image or the launcher changed. The warm-up runs
          // in the background: the launcher locks its own install, so a
          // command that calls yak meanwhile waits for it, and others don't.
          discard: async () => {
            await super.destroy()
            await this.meter.stopped()
          },
          ready: async () => {
            let made = await this.run(start ?? INSTALL, { timeout: TIMEOUT })
            if (made.exitCode) throw new Error(`sandbox start: ${made.stderr}`)
            if (start) return
            try {
              await this.spawn(WARM, {
                timeout: TIMEOUT,
                env: { YAKS_HOST: `https://${apex}` },
              })
            } catch (error) {
              await this.env.KERNEL.fault(
                `sandbox warm: ${error}`,
                String(this.ctx.id),
              )
            }
          },
        },
      ),
      this.ctx.storage,
      this.env.BLOBS,
      String(this.ctx.id),
      undefined,
      clock,
    )
    constructor(...made: ConstructorParameters<Sdk>) {
      super(...made)
      Object.assign(this, { allowedHostsOverride: undefined })
    }
    static {
      // Prototype methods remain RPC methods. Workspace operations share
      // preparation and wait for a save's packing or shutdown.
      for (
        let method of [
          'getProcess',
          'killProcess',
          'getProcessLogs',
          'mkdir',
          'writeFile',
          'readFile',
        ]
      ) {
        let invoke = Reflect.get(Base.prototype, method) as (
          ...args: unknown[]
        ) => Promise<unknown>
        Object.defineProperty(this.prototype, method, {
          value: function (this: Workbench, ...args: unknown[]) {
            let send = () => invoke.apply(this, args)
            return this.use(
              method == 'getProcess' ? () => statusRead(send, clock) : send,
            )
          },
        })
      }
    }
    // Foreground commands can change or exit the SDK shell. Background commands
    // can exit before its wrapper records their status. Let the SDK spawn and
    // track a fresh process instead; it also enforces the per-command timeout.
    private run(...args: Parameters<Exec>): ReturnType<Exec> {
      return super.execWithSessionToken(args[0], SESSIONLESS, args[1])
    }
    private spawn(...args: Parameters<Start>): ReturnType<Start> {
      return super.startProcess(args[0], args[1], SESSIONLESS)
    }
    override exec(...args: Parameters<Exec>): ReturnType<Exec> {
      return this.use(() => this.run(...args))
    }
    override startProcess(...args: Parameters<Start>): ReturnType<Start> {
      return this.use(() => this.spawn(...args))
    }
    private use<T>(act: () => Promise<T>) {
      return this.files.use(async () => {
        try {
          return await act()
        } finally {
          this.renewActivityTimeout()
          await this.meter.tick()
        }
      })
    }
    /** From now on this container's awake seconds are `space`'s. */
    bill(space: string) {
      return this.meter.bill(space, this.ctx.container?.running === true)
    }
    /** Start with the kept files back. Past `wait` ms it throws
     * {@link RESTORING} while the restore goes on for the next to ask. */
    async prepare(wait?: number) {
      let ready = this.use(() => Promise.resolve(true))
      let done = await (wait == null ? ready : within(ready, wait, clock))
      if (!done) throw new Error(RESTORING)
    }
    private raw(path: string) {
      return super.readFile(path, { encoding: 'none' })
    }
    readBytes(path: string) {
      let { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
      let opened = Promise.withResolvers<{
        stream: ReadableStream<Uint8Array>
        size: number
      }>()
      // Keep the workspace active until the caller reads or cancels the stream.
      this.use(async () => {
        let { content, size } = await this.raw(path)
        opened.resolve({ stream: readable, size })
        await content.pipeTo(writable)
      }).catch(opened.reject)
      return opened.promise
    }
    override async destroy(wait?: number) {
      await this.files.stop(() => super.destroy(), wait)
      await this.meter.stopped()
    }
    async purge() {
      await this.files.purge(() => super.destroy())
      await this.meter.stopped()
    }
    /** Start from the snapshot a backup restored, on the next call. */
    adopt(head: Head | SnapshotManifest) {
      return this.files.adopt(head)
    }
    /** The archives this object names, its container left as it is. */
    held() {
      return this.files.held()
    }
    override async onStop(...args: Parameters<SdkSandbox['onStop']>) {
      this.files.reset()
      await this.meter.stopped()
      await super.onStop(...args)
    }
    // A deploy or move that resets the object mid-snapshot fails this alarm, and
    // the runtime retries it on the new instance, whose activity has expired, so
    // it saves again. A save writes a new archive and moves the head only once
    // that archive is whole, so a cut one is never the head; a moved instance's
    // failure is the retry working, not a fault (@yaks/durable-object `moved`).
    override async onActivityExpired() {
      try {
        await this.files.idle(
          async () =>
            // Every later call waits for this check, so it can't wait forever.
            (await statusRead(() => super.listProcesses(), clock)).some((
              { status },
            ) => status == 'starting' || status == 'running'),
          () => super.destroy(),
        )
        if (this.ctx.container?.running) await this.meter.tick()
        else await this.meter.stopped()
      } catch (error) {
        if (!moved(error)) {
          await this.env.KERNEL.fault(String(error), String(this.ctx.id))
        }
        throw error
      }
    }
  }

  Object.defineProperty(Workbench, 'name', { value: name })
  // The inherited setter registers by class name; an own static field would
  // skip that registration. The hosts are the deployment's (`apex`).
  let platform = (req: Request, env: Env, out: { containerId: string }) =>
    carry(req, out.containerId, env.KERNEL).then(rehandshake)
  let restore = (req: Request, env: Env, out: { containerId: string }) =>
    snapshot(env.BLOBS, out.containerId, req)
  let signed = (req: Request, env: Env, out: { containerId: string }) =>
    req.headers.has('authorization')
      ? platform(req, env, out)
      : fetch(new Request(req, { redirect: 'manual' }))
  Workbench.outboundByHost = {
    [apex]: platform,
    [`*.${apex}`]: platform,
    [RECOVERY_HOST]: restore,
    ...Object.fromEntries(signs.map((host) => [host, signed])),
  }
  return Workbench
}
