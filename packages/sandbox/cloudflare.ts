// Cloudflare containers as sandbox providers. The namespace supplies the
// deployed image; the host supplies invocation environment and RPC retry policy.
// Grants, accounts and billing are not container concerns.
import { type Clock, sleep, system, within } from '@yaks/fp'
import { type Bundle, type Comp, identityEid } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import {
  quote,
  shellStat,
  tooBig,
  unbase64,
  type Workspace,
} from '@yaks/machine'
import type {
  SandboxFile,
  SandboxProvider,
  SandboxRef,
  SandboxRequest,
} from './provider.ts'

/** How a command runs in the container: where, for how long at most, and with
 * what beside the container's own environment. */
type Run = { cwd?: string; timeout?: number; env?: Record<string, string> }

/** One sandbox, as this file asks for it: what the tools do with it, plus the
 * one knob the deploy has no way to set. The SDK's process calls answer
 * objects carrying methods as well; only their data is read here. */
export type Box = {
  getState(): Promise<{ status: string }>
  exec(
    cmd: string,
    opts?: Run,
  ): Promise<{ stdout: string; stderr: string; exitCode: number }>
  startProcess(
    cmd: string,
    opts?: Run & { autoCleanup?: boolean; processId?: string },
  ): Promise<{ id: string; pid?: number }>
  getProcess(
    id: string,
  ): Promise<{ pid?: number; status: string; exitCode?: number } | null>
  killProcess(id: string): Promise<unknown>
  getProcessLogs(id: string): Promise<{ stdout: string; stderr: string }>
  mkdir(path: string, opts?: { recursive?: boolean }): Promise<unknown>
  writeFile(
    path: string,
    content: string,
    opts?: { encoding?: string },
  ): unknown
  readFile(
    path: string,
    opts?: { encoding?: string },
  ): Promise<{ content: string }>
  readBytes(path: string): Promise<Bytes>
  /** Stop, its files kept first. Past `wait` ms it throws {@link SAVING}. */
  destroy(wait?: number): Promise<unknown>
  setSleepAfter?(after: string): unknown
}

type Bytes = { stream: ReadableStream<Uint8Array>; size: number }

/** The sandboxes binding: a Durable Object namespace handing out one by name. */
export type Sandboxes = {
  idFromName(name: string): unknown
  get(id: unknown): Box
}

/** The deployed image's writable working directory. */
export let CWD = '/workspace'
/** Commands have a four-minute ceiling, including background processes. */
export let TIMEOUT = 240_000
/** An idle workbench releases its container after one minute. */
export let NAP = 60
export let SLEEP = `${NAP / 60}m`
/** How long one call keeps a container awake, in seconds: the longest
 * command, then the nap before it sleeps on its own. */
export let HELD = TIMEOUT / 1000 + NAP

let POOL_WAIT = 90_000
let POOL_POLL = 2_000
let MAX_INSTANCES = 'Maximum number of running container instances exceeded'
export let POOL_BUSY =
  'All sandbox containers are busy. Try the same call again shortly.'

let capacity = (error: unknown): boolean => {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (cause.message.includes(MAX_INSTANCES)) return true
  }
  return false
}

/** Wait for a free slot during startup, before any workspace operation runs.
 * The window gives an idle workbench time to snapshot and release its slot. */
export let admitted = async <T>(
  start: () => T | Promise<T>,
  clock: Clock = system,
): Promise<T> => {
  let until = clock.now() + POOL_WAIT
  for (;;) {
    try {
      return await start()
    } catch (error) {
      if (!capacity(error)) throw error
      let left = until - clock.now()
      if (left <= 0) throw new Error(POOL_BUSY, { cause: error })
      await sleep(Math.min(left, POOL_POLL), undefined, clock)
    }
  }
}

let STATUS_WAIT = 5_000

let UPDATE_WAIT = 5 * 60_000
let UPDATE_POLL = 10_000

// A kernel can take a deployment before its active workbench. Cloudflare
// defers the object's update for up to five minutes. Only its missing stream
// RPC means it has yet to update. A file error must still reach the caller.
let afterUpdate = async <T>(read: () => Promise<T>, clock = system) => {
  let until = clock.now() + UPDATE_WAIT
  for (;;) {
    try {
      return await read()
    } catch (error) {
      let left = until - clock.now()
      if (
        left <= 0 || !(error instanceof Error) ||
        !error.message.includes(
          'RPC receiver does not implement the method "readBytes"',
        )
      ) throw error
      await sleep(Math.min(left, UPDATE_POLL), undefined, clock)
    }
  }
}

/** What a container that answers no status read is said to have done. Only an
 * error's message crosses from the object to its caller, so it is known by it. */
export let STATUS_SILENT =
  'The sandbox did not answer a process status read in time.'

/** Whether a call failed on a status read its container did not answer. The
 * read changes nothing, so it may be asked again. */
export let silent = (error: unknown): boolean =>
  error instanceof Error && error.message.includes(STATUS_SILENT)

/** What a container still saving its files says to a caller whose wait is
 * over. The save goes on, and asking again waits for the same one. */
export let SAVING =
  'The sandbox is still saving its files. Ask again to wait for it to finish.'

/** What a container still starting or unpacking its files says to a caller
 * whose wait is over. The restore goes on, and the caller's own call has not
 * run, so it is safe to send again. */
export let RESTORING =
  'The sandbox is still restoring its files. Ask again to wait for it to finish.'

/** A status read, answered or given up on. It is short and changes nothing,
 * but the SDK's RPC connection sets no deadline on a call, so one the container
 * never answers would wait as long as its caller does. A silent read is asked
 * once more, then thrown as {@link STATUS_SILENT}. */
export let statusRead = async <T>(
  read: () => Promise<T>,
  clock: Clock = system,
): Promise<T> => {
  for (let tries = 0; tries < 2; tries++) {
    let said = await within(
      read().then((value) => ({ value })),
      STATUS_WAIT,
      clock,
    )
    if (said) return said.value
  }
  throw new Error(STATUS_SILENT)
}

/** The container a group lends one person, by name: one each, so the
 * person's every way in reaches one workbench. The group's id rather than a
 * name of it, since a renamed group keeps its containers. */
export let named = (within: string, to: string) => `build-${within}-${to}`

/** Where a group's lent sandboxes are kept: a graph store's reads and
 * writes, `lent` among its words. A `live` read is asked of the store now,
 * never answered from one this request already made. */
export type Lending = {
  read(line: string): Bundle[] | Promise<Bundle[]>
  live?(line: string): Bundle[] | Promise<Bundle[]>
  apply(bundles: Bundle[]): unknown
}

/** One lent sandbox: whom it is lent to, the second it sleeps by (0 once it
 * is known to be asleep), the group, and for a linked machine's its link and
 * whether the machine disposed of it. */
export type Lent = {
  to: string
  until: number
  within?: string
  link?: string
  disposed?: boolean
  /** whether its container is of the coder class */
  coder?: boolean
}

let iso = (second: number) => new Date(second * 1000).toISOString()
let lentEid = (within: string, to: string) => identityEid('lent', [within, to])

let lentRow = (
  within: string,
  to: string,
  until: number | null,
  more: Comp = {},
): Bundle => ({
  entity: { eid: lentEid(within, to) },
  lent: { to, within, until: until == null ? null : iso(until), ...more },
})

let lentOf = (row: Bundle): Lent => {
  let { to, until, within, link, disposed, coder } = row.lent as Comp
  return {
    to: String(to),
    until: until ? Math.floor(Date.parse(String(until)) / 1000) : 0,
    ...within ? { within: String(within) } : {},
    ...link ? { link: String(link) } : {},
    ...disposed ? { disposed: true } : {},
    ...coder ? { coder: true } : {},
  }
}

// Every sandbox awake at second `now`, whichever group's: a handful, found by
// the index on `until`, however many asleep ones the store keeps.
let awakeAt = async (
  store: Lending,
  now: number,
  live = false,
): Promise<Lent[]> => {
  let q = `.lent.until>${iso(now)}`
  return (await (live && store.live ? store.live(q) : store.read(q))).map(
    lentOf,
  )
}

/** Every sandbox the group has lent, awake or asleep: whose editable files
 * must survive group trash, members who have since left included. */
export let lending = async (
  store: Lending,
  within: string,
): Promise<Lent[]> => (await store.read(`.lent.within=${within}`)).map(lentOf)

/** Every sandbox any group has lent. */
export let everyLent = async (
  store: Pick<Lending, 'read'>,
): Promise<Lent[]> => (await store.read('.lent')).map(lentOf)

/** Every linked machine's sandbox awake now, whichever group's, read past any
 * cache: which machine a container's own call is made for. */
export let linkedAwake = async (
  store: Lending,
  now: number = Date.now(),
): Promise<Lent[]> =>
  (await awakeAt(store, Math.floor(now / 1000), true)).filter((l) =>
    l.link && !l.disposed
  )

/** How many of the group's sandboxes are awake at second `now` beside `to`'s. */
export let awakeBeside = (lent: Lent[], to: string, now: number): number =>
  lent.filter((l) => l.to != to && l.until > now).length

/** The holds a host has already made, by group and person, and the second
 * each lasts until: what lets a hold with more than half of it left be
 * answered without reading the store ({@link hold}). One per host process,
 * from {@link holds}. */
export type Holds = Map<string, number>

/** An empty {@link Holds}. */
export let holds = (): Holds => new Map()

let holdKey = (within: string, to: string) => `${within} ${to}`

/**
 * `to`'s sandbox in the group, held awake for {@link HELD} more seconds —
 * unless `allowed` others already are, when nothing is written and the answer
 * is how many. A linked machine's ({@link holdLinked}) are not among them. The row is written only once its hold is half spent: a build
 * calls faster than its store need hear about it.
 *
 * Given the `known` holds this host made, a hold with more than half of it
 * left is answered from them, without reading the store: the place is already
 * this person's, so who else is awake cannot take it back. A read of a busy
 * store is then paid once in {@link HELD}/2 seconds rather than on every call.
 */
export let hold = async (
  store: Lending,
  within: string,
  to: string,
  allowed: number,
  now: number = Date.now(),
  known?: Holds,
): Promise<{ held: true } | { held: false; awake: number }> => {
  let t = Math.floor(now / 1000)
  let key = holdKey(within, to)
  let was = known?.get(key)
  if (was != null && was - t > HELD / 2) return { held: true }
  let lent = (await awakeAt(store, t)).filter((l) =>
    l.within == within && !l.link
  )
  let awake = awakeBeside(lent, to, t)
  if (awake >= allowed) {
    known?.delete(key)
    return { held: false, awake }
  }
  let mine = lent.find((l) => l.to == to)
  let until = mine?.until ?? 0
  if (!mine || mine.until - t <= HELD / 2) {
    await store.apply([lentRow(within, to, t + HELD)])
    until = t + HELD
  }
  known?.set(key, until)
  return { held: true }
}

/** Whom a linked machine's sandbox `id` is lent to: an id of its own, derived
 * so that no id a machine sends can name a member's sandbox. */
export let linkedTo = (within: string, id: string): string =>
  identityEid('linked_sandbox', [within, id])

/** The sandbox lent to `to` in the group, if one ever was. */
export let lentTo = async (
  store: Lending,
  within: string,
  to: string,
): Promise<Lent | undefined> =>
  (await store.read(`.entity.eid=${lentEid(within, to)}&.lent`)).map(lentOf)[0]

// The row every linked machine's new hold moves. Two requests that counted the
// same places both write it from the count they read, and only one lands.
let TURN = identityEid('lent_turn', ['machines'])

/**
 * A linked machine's sandbox held awake as {@link hold} holds a member's, but
 * counted apart: at most `allowed.group` of the group's machine and
 * `allowed.pool` of every machine's are awake at once, so the containers past
 * those are always the members'. One already awake keeps its place. A new one
 * is counted and written as one turn, counted again when another took a place
 * meanwhile. Answers what was full, or nothing once it is held.
 */
export let holdLinked = async (
  store: Lending,
  { within, to, link, coder }: {
    within: string
    to: string
    link: string
    coder?: boolean
  },
  allowed: { group: number; pool: number; seconds: number },
  now: number,
): Promise<'group' | 'pool' | 'changed' | undefined> => {
  let t = Math.floor(now / 1000)
  let row = lentRow(within, to, t + allowed.seconds, { link, coder: !!coder })
  let live = (q: string) => store.live ? store.live(q) : store.read(q)
  for (let attempt = 0; attempt < 12; attempt++) {
    // Read the turn first. A competing hold after it makes this write stale.
    let [turn] = await live(`.entity.eid=${TURN}&.lent_turn`)
    let [kept] = await live(`.entity.eid=${row.entity.eid}&.lent`)
    let lent = kept && lentOf(kept)
    if (lent && (lent.disposed || !!lent.coder != !!coder)) return 'changed'
    let awake = (await awakeAt(store, t, true)).filter((l) => l.link)
    let mine = (l: Lent) => l.to == to && l.within == within
    if (!awake.some(mine)) {
      if (awake.filter((l) => l.within == within).length >= allowed.group) {
        return 'group'
      }
      if (awake.filter((l) => !!l.coder == !!coder).length >= allowed.pool) {
        return 'pool'
      }
    }
    let count = (turn?.lent_turn as { count?: number } | undefined)?.count ?? 0
    try {
      await store.apply([{
        ...row,
        $was: kept ? { lent: { disposed: null } } : { entity: { eid: null } },
      }, {
        entity: { eid: TURN },
        lent_turn: { count: count + 1 },
        $was: turn
          ? { lent_turn: { count: token(count) } }
          : { entity: { eid: null } },
      }])
      return
    } catch (error) {
      if (!(error instanceof Stale)) throw error
    }
  }
  return 'pool'
}

/** Mark a linked machine's sandbox disposed of, or, with null, restored. */
export let disposeLinked = async (
  store: Lending,
  { within, to }: { within: string; to: string },
  at: number | null,
): Promise<void> => {
  await store.apply([
    lentRow(within, to, null, {
      disposed: at == null ? null : new Date(at).toISOString(),
    }),
  ])
}

/** `to`'s sandbox in the group, asleep: a stopped container gives its place
 * back at once rather than when its nap would, and the `known` hold with it. */
export let slept = async (
  store: Lending,
  within: string,
  to: string,
  known?: Holds,
): Promise<void> => {
  known?.delete(holdKey(within, to))
  await store.apply([lentRow(within, to, null)])
}

/** Stored outside the container. locked serializes lifecycle calls across
 * hosts; save is durable before it resolves. Disposal receipts must be kept. */
export type CloudflareLifecycle = {
  locked<T>(
    id: string,
    act: (receipt: {
      state?: 'provisioning' | 'ready' | 'disposing' | 'released'
      save(
        state: 'provisioning' | 'ready' | 'disposing' | 'released',
      ): Promise<void>
    }) => Promise<T>,
  ): Promise<T>
}

export type CloudflareOptions = {
  /** Mandatory for durable sandbox lifecycle, unless `ephemeral`. */
  lifecycle?: CloudflareLifecycle
  /** The container's disk does not outlive its {@link NAP}: connect wakes a
   * fresh one from the deployed image and keeps no lifecycle receipts, as a
   * deployed Cloudflare Container does. */
  ephemeral?: boolean
  /** Preserve recoverable writable storage, then stop the container. This
   * boundary owns teardown; disposal never calls destroy on its own. */
  trash?: (ref: SandboxRef, box: Box) => Promise<void>
  /** Explicitly restore a durable resource retained by trash. */
  restore?: (ref: SandboxRef, box: Box) => Promise<void>
  env?: () => Promise<Record<string, string>>
  retry?: <T>(send: () => T | Promise<T>) => Promise<T>
  clock?: Clock
  sleepError?: (error: unknown) => void
}

/** Cloudflare's synchronous exec is also used to expand artifact globs. */
export type CloudflareProvider = SandboxProvider & {
  exec(ref: SandboxRef, command: string): ReturnType<Box['exec']>
  open(ref: SandboxRef, path: string): Promise<Bytes>
  /** writes one file's bytes, as `export` reads them: an absolute path is
   * kept, a relative one is under {@link CWD}, and its directory is made */
  put(ref: SandboxRef, file: SandboxFile): Promise<void>
}

let exported = (path: string) => {
  if (!path || path.split('/').includes('..')) {
    throw new Error(`cloudflare: invalid export path: ${path}`)
  }
  return path.startsWith('/') ? path : `${CWD}/${path}`
}

let base64 = (bytes: Uint8Array): string => {
  let parts: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  }
  return btoa(parts.join(''))
}
let checked = async (box: Box, command: string): Promise<string> => {
  let result = await box.exec(command, { timeout: TIMEOUT })
  if (result.exitCode !== 0) {
    throw new Error(`cloudflare: workspace command failed: ${result.stderr}`)
  }
  return result.stdout
}

/** A provider bound to one deployed container namespace. Stable request ids
 * are the namespace names, so connect, export and dispose need no live handle.
 * `from`, `image` and addresses are refused: this namespace boots its deployed
 * image, not a graph commit or an existing sandbox. */
export let cloudflareProvider = (
  ns: Sandboxes,
  options: CloudflareOptions = {},
): CloudflareProvider => {
  let retry = options.retry ??
    (async <T>(send: () => T | Promise<T>) => await send())
  let boxOf = (ref: SandboxRef, invocation = true, internal = false): Box => {
    if (ref.address != null) {
      throw new Error('cloudflare: cannot attach an existing sandbox')
    }
    let call = <T>(send: (box: Box) => T | Promise<T>) =>
      retry(async () => {
        if (options.ephemeral || internal) {
          return await send(ns.get(ns.idFromName(ref.id)))
        }
        if (!options.lifecycle) {
          throw new Error('cloudflare: durable lifecycle storage is required')
        }
        return await options.lifecycle.locked(ref.id, async ({ state }) => {
          if (state != 'ready') {
            throw new Error('cloudflare: sandbox is not ready or was disposed')
          }
          let box = ns.get(ns.idFromName(ref.id))
          let { status } = await box.getState()
          if (status != 'running' && status != 'healthy') {
            throw new Error(
              'cloudflare: sandbox storage is unavailable; refusing recreation',
            )
          }
          // Hold the lifecycle lock through RPC completion: disposal cannot
          // race a stale workspace handle into recreating destroyed storage.
          return await send(box)
        })
      })
    let dressed = async <T extends Run>(opts?: T) => ({
      ...opts,
      ...(invocation
        ? { env: { ...await options.env?.(), ...opts?.env } }
        : {}),
    })
    return {
      exec: (cmd, opts) =>
        call(async (box) => box.exec(cmd, await dressed(opts))),
      getState: () => call((box) => box.getState()),
      startProcess: (cmd, opts) => {
        let sent = false, failure: unknown
        return call(async (box) => {
          let id = opts?.processId
          if (sent) {
            if (id) {
              let found = await box.getProcess(id)
              if (found) return { id, pid: found.pid }
            }
            throw new Error('Sandbox process start could not be confirmed', {
              cause: failure,
            })
          }
          let args = await dressed(opts)
          sent = true
          try {
            return await box.startProcess(cmd, args)
          } catch (error) {
            failure = error
            throw error
          }
        })
      },
      getProcess: (id) => call((box) => box.getProcess(id)),
      killProcess: (id) => call((box) => box.killProcess(id)),
      getProcessLogs: (id) => call((box) => box.getProcessLogs(id)),
      mkdir: (path, opts) => call((box) => box.mkdir(path, opts)),
      writeFile: (path, content, opts) =>
        call((box) => box.writeFile(path, content, opts)),
      readFile: (path, opts) => call((box) => box.readFile(path, opts)),
      readBytes: (path) => call((box) => box.readBytes(path)),
      destroy: () => call((box) => box.destroy()),
      setSleepAfter: (after) => call((box) => box.setSleepAfter?.(after)),
    }
  }
  let lifecycle = <T>(
    ref: SandboxRef,
    act: (
      receipt: Parameters<Parameters<CloudflareLifecycle['locked']>[1]>[0],
    ) => Promise<T>,
  ) => {
    // Validate addresses even when no lifecycle store is configured.
    boxOf(ref)
    if (!options.lifecycle) {
      throw new Error('cloudflare: durable lifecycle storage is required')
    }
    return options.lifecycle.locked(ref.id, act)
  }
  let connection = (ref: SandboxRef) => ({
    workspace: workspaceOf(boxOf(ref)),
    root: CWD,
  })
  return {
    request: async (request: SandboxRequest) => {
      if (request.from != null || request.image != null) {
        throw new Error(
          "cloudflare: uses the namespace's deployed image; from and image are unsupported",
        )
      }
      let prepare = async () => {
        let box = boxOf(request, true, true)
        // mkdir is idempotent and starts the namespace's deployed image.
        if (!options.ephemeral) await box.mkdir(CWD, { recursive: true })
        await Promise.resolve(box.setSleepAfter?.(SLEEP)).catch((e) =>
          options.sleepError?.(e)
        )
        return connection(request)
      }
      if (options.ephemeral) return await prepare()
      return await lifecycle(request, async (receipt) => {
        if (receipt.state == 'released' || receipt.state == 'disposing') {
          throw new Error('cloudflare: sandbox was disposed; request a new id')
        }
        if (receipt.state == 'ready') {
          let { status } = await boxOf(request, true, true).getState()
          if (status != 'running' && status != 'healthy') {
            throw new Error(
              'cloudflare: sandbox storage is unavailable; refusing recreation',
            )
          }
          return connection(request)
        }
        if (receipt.state == 'provisioning') {
          // An interrupted first request may have created writable storage.
          // A stopped/missing instance cannot prove that storage survived.
          let { status } = await boxOf(request, true, true).getState()
          if (status != 'running' && status != 'healthy') {
            throw new Error(
              'cloudflare: interrupted provisioning; refusing recreation',
            )
          }
        }
        await receipt.save('provisioning')
        let lent = await prepare()
        await receipt.save('ready')
        return lent
      })
    },
    connect: async (ref) => {
      if (options.ephemeral) return connection(ref)
      return await lifecycle(ref, async ({ state }) => {
        if (state != 'ready') {
          throw new Error('cloudflare: sandbox is not ready or was disposed')
        }
        let { status } = await boxOf(ref, true, true).getState()
        if (status != 'running' && status != 'healthy') {
          throw new Error(
            'cloudflare: sandbox storage is unavailable; refusing recreation',
          )
        }
        return connection(ref)
      })
    },
    dispose: async (ref) => {
      if (!options.trash) {
        throw new Error('cloudflare: recoverable trash storage is required')
      }
      boxOf(ref)
      let trash = () =>
        retry(() => options.trash!(ref, ns.get(ns.idFromName(ref.id))))
      if (options.ephemeral) {
        await trash()
        return
      }
      await lifecycle(ref, async (receipt) => {
        if (receipt.state == 'released') return
        await receipt.save('disposing')
        await trash()
        await receipt.save('released')
      })
    },
    restore: async (ref) => {
      if (!options.restore) {
        throw new Error('cloudflare: restore is not configured')
      }
      await lifecycle(ref, async (receipt) => {
        if (receipt.state == 'ready') return
        await retry(() => options.restore!(ref, ns.get(ns.idFromName(ref.id))))
        await receipt.save('ready')
      })
    },
    exec: (ref, command) => boxOf(ref).exec(command, { cwd: CWD }),
    open: (ref, path) => {
      let at = exported(path)
      let box = boxOf(ref)
      return afterUpdate(() => box.readBytes(at), options.clock)
    },
    put: async (ref, { path, bytes }) => {
      let box = boxOf(ref)
      let at = path.startsWith('/') ? path : `${CWD}/${path}`
      await writeFile(box, at, base64(bytes), 'base64')
    },
    export: async function* (ref, paths) {
      // Absolute paths are kept for sandbox_ship's published contract. Relative
      // paths resolve from the deployed image's workspace.
      let box = boxOf(ref)
      for (let path of paths) {
        let { content } = await box.readFile(
          exported(path),
          { encoding: 'base64' },
        )
        yield {
          path,
          bytes: Uint8Array.from(atob(content.trim()), (c) => c.charCodeAt(0)),
        }
      }
    },
  }
}

// What the container calls a process that has not ended yet.
let RUNNING = new Set(['starting', 'running'])

// An SDK error as `name: message`. Durable Object RPC can put the SDK error's
// name in a plain Error message.
let sdkSaid = (error: unknown): string =>
  !(error instanceof Error)
    ? ''
    : error.name == 'Error'
    ? error.message
    : `${error.name}: ${error.message}`

let missingOnKill = (error: unknown, id: string): boolean =>
  sdkSaid(error).startsWith(
    `CommandNotFoundError: Command '${id}' not found or already completed in session '`,
  )

let missingLogs = (error: unknown, id: string): boolean =>
  sdkSaid(error).startsWith(`ProcessNotFoundError: Process ${id} not found`)

// The container writes a command's record to its disk as the command ends, and
// forgets the command when that write fails.
let NO_OUTPUT =
  'The sandbox kept no output for this command. Its disk may be full: check with df -h.'

let lines = (said: string) => said ? said.replace(/\n$/, '').split('\n') : []

// The container's file calls stand elsewhere, so a relative path is put under
// the working directory, as the commands' is.
let under = (path: string) => path.startsWith('/') ? path : `${CWD}/${path}`

/**
 * A container as the workspace @yaks/harness's machine tools run on
 * (`machineTools`). Every command is a background process of the container's
 * own, bounded by {@link TIMEOUT} and kept after it exits so a later `wait`
 * still finds its code; the container's destruction clears them all.
 *
 * Its output is two streams where a box has one, so an answer's tail is what
 * it printed to stdout followed by what it printed to stderr, where a
 * compiler's errors are. A kill is the container's one kill: it takes no
 * signal, so SIGTERM and SIGKILL are the same call.
 */
let workspaceOf = (box: Box): Workspace => ({
  // Every look is a call into the container, so it looks twice a second.
  poll: 500,
  start: async (command, cwd, call) =>
    (await box.startProcess(command, {
      cwd: cwd ? under(cwd) : CWD,
      timeout: TIMEOUT,
      autoCleanup: false,
      ...call ? { processId: call } : {},
    })).id,
  receipt: async (call) => await box.getProcess(call) ? call : undefined,
  look: async (id) => {
    let p = await box.getProcess(id)
    return p && {
      ...p.pid ? { pid: p.pid } : {},
      ...RUNNING.has(p.status) ? {} : { exit: { code: p.exitCode ?? null } },
    }
  },
  tail: async (id, n) => {
    try {
      let { stdout, stderr } = await box.getProcessLogs(id)
      return [...lines(stdout), ...lines(stderr)].slice(-n)
    } catch (error) {
      if (!missingLogs(error, id)) throw error
      return [NO_OUTPUT].slice(-n)
    }
  },
  kill: async (id) => {
    try {
      await box.killProcess(id)
    } catch (error) {
      if (!missingOnKill(error, id)) throw error
      // The command can finish between stop's status read and the kill, or
      // before a retried kill. Only accept the refusal if nothing remains to kill.
      let p = await box.getProcess(id)
      if (p && RUNNING.has(p.status)) throw error
    }
  },
  read: async (path) => (await box.readFile(under(path))).content,
  readBytes: async (path, max) => {
    let size = Number(
      await checked(box, `cd ${CWD} && stat -L -c %s -- ${quote(path)}`),
    )
    if (size > max) throw tooBig(path, size, max)
    let { content } = await box.readFile(under(path), { encoding: 'base64' })
    return unbase64(content)
  },
  stat: shellStat((script) => checked(box, `cd ${CWD} || exit 1\n${script}`)),
  write: (path, content) => writeFile(box, under(path), content),
  writeBytes: (path, bytes) =>
    writeFile(box, under(path), base64(bytes), 'base64'),
})

let writeFile = async (
  box: Box,
  path: string,
  content: string,
  encoding?: 'base64',
) => {
  let dir = path.slice(0, path.lastIndexOf('/'))
  // The working directory always stands, so a file in it is one round trip.
  if (dir && dir != CWD) await box.mkdir(dir, { recursive: true })
  await box.writeFile(path, content, encoding ? { encoding } : undefined)
}
