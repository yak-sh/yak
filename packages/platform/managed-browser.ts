import type { Socket as Wire } from '@yaks/api'

type Socket = Wire<string | Uint8Array>
import {
  BrowserActionError,
  type BrowserNext,
  browserRun,
  type Frame,
  type Run,
} from '@yaks/browser'
import type { Checkpoint, ManagedOptions } from '@yaks/browser/driver'
import type { Credential, SignInState, Site } from '@yaks/browser/site'
import { type Clock, type Hold, locks, system } from '@yaks/fp'
import { browserDollars } from './meter.ts'
import {
  type Command,
  type Lease,
  type Principal,
  type Usage,
  viewerMessage,
} from './managed-browser-wire.ts'

export let BROWSER_INCREMENT: number = 60_000
export let BROWSER_IDLE: number = 5 * 60_000
export let BROWSER_RECEIPT_WAIT: number = 2 * 60_000

/** Browser allocation and the always-active 128 MiB relay, at overage rates.
 * Cloudflare counts twenty inbound socket messages as one billed request. */
export let managedBrowserDollars = (
  browserMs: number,
  relayMs: number,
  requests: number,
  received = 0,
): number =>
  browserDollars(browserMs) + relayMs / 1000 * 0.125 * 12.5 / 1e6 +
  (requests + received / 20) * 0.15 / 1e6

type Storage = {
  get<T>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
  delete(key: string): Promise<boolean>
  setAlarm(at: number): Promise<void>
  deleteAlarm(): Promise<void>
}

type BrowserDeps = {
  time?: Clock
  hold: Hold
  storage: Storage
  report(lease: Lease, stage: string): void
  allows(lease: Lease): Promise<boolean>
  credential(lease: Lease): Promise<Credential | undefined>
  remembered(lease: Lease): Promise<SignInState | undefined>
  remember(lease: Lease, state: SignInState): Promise<number | undefined>
  forget(revision: string): Promise<void>
  reserve(lease: Lease, increment: number, until: number): Promise<void>
  settle(
    lease: Lease,
    increment: number | undefined,
    dollars: number,
  ): Promise<boolean>
  finish(lease: Lease, usage: Usage): Promise<void>
  checkpoint(lease: Lease): Promise<Checkpoint | undefined>
  saveCheckpoint(lease: Lease, checkpoint: Checkpoint): Promise<void>
  open(
    site: Site,
    options: Pick<
      ManagedOptions,
      'opened' | 'released' | 'checkpoint' | 'save'
    >,
    lease: Lease,
  ): Promise<Parameters<typeof browserRun>[0]>
  release(remote: string, lease: Lease): Promise<void>
  viewer(): { socket: Socket; answer: Response }
}

type Increment = {
  number: number
  until: number
  held?: true
  total?: number
}

type Receipt = Lease & {
  /** The expiry of a three-minute run already in flight at deploy. */
  until?: number
  site?: Site
  touched?: number
  increment?: Increment
  billed?: number
  browserMs?: number
  started: number
  browserAt?: number
  remote?: string
  requests: number
  received?: number
  frames: number
  bytes: number
  ended?: number
  outcome?: string
  refusal?: string
  next?: BrowserNext
}

export type ManagedBrowser = {
  start(
    lease: Lease,
    site: Site,
    restore: boolean,
  ): Promise<{ mode: string; restored: boolean }>
  act(
    who: Principal,
    id: string,
    action: Command,
  ): Promise<Record<string, unknown>>
  watch(who: Pick<Principal, 'person' | 'space'>, id: string): Promise<Response>
  revoke(revision: string): Promise<void>
  forget(revision: string): Promise<void>
  alarm(): Promise<void>
}

type SavedSignIn = { revision: string; until: number }

let KEY = 'run'
let LAST = 'last-run'
let SAVED = 'saved-sign-in'
let equal = (a: Principal, b: Principal) =>
  a.person == b.person && a.space == b.space &&
  a.agent == b.agent && a.conversation == b.conversation

type EndedRun = Principal & {
  id: string
  outcome: string
  refusal?: string
  next?: BrowserNext
}

let endedReasons: Record<string, string> = {
  expired:
    'Browser expired. The run reached its time limit. Start a new browser if you still need one.',
  idle:
    'Browser closed after five minutes without agent activity or a viewer. Start a new browser if you still need one.',
  revoked:
    'Access ended. This space no longer has access to the saved sign-in. Check the space’s Connections page before starting another browser.',
  failed: 'Browser closed before sign-in completed.',
}

let endedRun = (outcome: string, refusal?: string, next?: BrowserNext) =>
  new BrowserActionError(
    refusal ?? endedReasons[outcome] ??
      'Browser closed. The run has ended.',
    refusal
      ? next
      : outcome == 'failed' || outcome == 'revoked'
      ? 'connection'
      : 'restart',
  )

export let managedBrowser = (deps: BrowserDeps): ManagedBrowser => {
  let time = deps.time ?? system
  let { storage } = deps
  let lock = locks(time)
  let serial = <T>(work: () => Promise<T>) => lock(KEY, work)
  type Entry = { record: Receipt; run?: Run; viewers: Set<string> }
  let active: Entry | undefined
  let seen = async (): Promise<typeof active> =>
    active ??
      await storage.get<Receipt>(KEY).then((record) =>
        record && (active = { record, viewers: new Set() })
      )
  let save = (record: Receipt) => storage.put(KEY, record)
  let fault = (record: Receipt, stage: string) => deps.report(record, stage)

  let remembered = () => storage.get<SavedSignIn>(SAVED)
  let idleAt = ({ record, viewers, run }: Entry) =>
    viewers.size || run?.mode == 'person'
      ? Infinity
      : (record.touched ?? record.started) + BROWSER_IDLE
  let rearm = async () => {
    let saved = await remembered()
    let next = Math.min(
      active?.record.until ?? active?.record.increment?.until ?? Infinity,
      active ? idleAt(active) : Infinity,
      saved?.until ?? Infinity,
    )
    if (Number.isFinite(next)) {
      await storage.setAlarm(Math.max(time.now() + 1, next))
    } else await storage.deleteAlarm()
  }
  let forget = async (revision: string) => {
    await deps.forget(revision)
    if ((await remembered())?.revision == revision) await storage.delete(SAVED)
  }
  let remember = async (lease: Lease, state: SignInState) => {
    let until = await deps.remember(lease, state)
    if (until == null) return
    await storage.put(SAVED, { revision: lease.revision, until })
    await rearm()
  }

  let usageOf = (record: Receipt, now: number): Usage => {
    let ended = Math.min(record.ended ?? now, record.until ?? Infinity)
    let browserMs = (record.browserMs ?? 0) +
      (record.browserAt == null ? 0 : Math.max(0, ended - record.browserAt))
    let relayMs = Math.max(0, ended - record.started)
    return {
      browserMs,
      relayMs,
      requests: record.requests,
      received: record.received ?? 0,
      frames: record.frames,
      bytes: record.bytes,
      dollars: record.machine ? 0 : managedBrowserDollars(
        browserMs,
        relayMs,
        record.requests,
        record.received,
      ),
      outcome: record.outcome ?? 'closed',
    }
  }

  let invoice = async (record: Receipt) => {
    let increment = record.increment
    if (!increment) {
      return record.until != null &&
        await deps.settle(
          record,
          undefined,
          usageOf(record, time.now()).dollars,
        )
    }
    if (!increment.held) {
      // An interrupted reservation may have committed. Settle it even though
      // this controller never used the increment.
      return await deps.settle(record, increment.number, 0)
    }
    if (increment.total == null) {
      increment.total = usageOf(record, time.now()).dollars
      await save(record)
    }
    let dollars = increment.total - (record.billed ?? 0)
    if (!await deps.settle(record, increment.number, dollars)) {
      throw new Error('Managed browser has no spend reservation')
    }
    return true
  }

  let released = async (record: Receipt, at: number) => {
    if (record.browserAt != null) {
      let ended = Math.min(record.ended ?? at, record.until ?? Infinity)
      record.browserMs = (record.browserMs ?? 0) +
        Math.max(0, ended - record.browserAt)
    }
    record.browserAt = undefined
    record.remote = undefined
    await save(record)
  }
  let release = async (record: Receipt) => {
    if (!record.remote) return
    await deps.release(record.remote, record)
    await released(record, time.now())
  }

  let close = async (
    entry: Entry,
    outcome: string,
    refusal?: string,
    next?: BrowserNext,
  ) => {
    let { record, run } = entry
    if (record.ended == null) {
      record.ended = time.now()
      record.outcome = outcome
      record.refusal = refusal
      record.next = next
      await save(record)
    }
    await run?.close().catch(() => fault(record, 'closing the controller'))
    await release(record)
    let charged = await invoice(record)
    let usage = usageOf(record, time.now())
    // The last charged increment may have ended before renewal was refused.
    usage.dollars = record.increment?.total ?? record.billed ??
      (charged ? usage.dollars : 0)
    if (charged || record.billed != null) await deps.finish(record, usage)
    let { id, person, space, agent, conversation } = record
    await storage.put(
      LAST,
      {
        id,
        person,
        space,
        agent,
        conversation,
        outcome: usage.outcome,
        refusal: record.refusal,
        next: record.next,
      } satisfies EndedRun,
    )
    await storage.delete(KEY)
    active = undefined
    await rearm()
    return usage
  }

  let closing = (entry: Entry) => {
    if (entry.record.ended != null) return
    deps.hold(
      serial(async () => {
        if (active === entry) await close(entry, 'closed')
      }).catch(() =>
        fault(entry.record, 'reconciling a closed managed browser')
      ),
    )
  }

  let failedSignIn = async (entry: Entry, error: unknown) => {
    if (error instanceof BrowserActionError) {
      await close(entry, 'failed', error.message, error.next)
    } else await close(entry, 'failed')
  }

  let signIn = async (entry: Entry, run: Run) => {
    try {
      let mode = await run.signIn()
      if (mode == 'closed') throw endedRun('failed')
      return mode
    } catch (error) {
      if (run.mode == 'closed') await failedSignIn(entry, error)
      throw error
    }
  }

  let connect = async (entry: Entry, resuming: boolean) => {
    let { record } = entry
    let driver = await deps.open(record.site!, {
      opened: async (remote, at) => {
        if (record.ended != null) {
          throw new Error('Browser allocation arrived after close')
        }
        if (record.remote) await released(record, at)
        record.remote = remote
        record.browserAt = at
        await save(record)
      },
      released: (at) => released(record, at),
      checkpoint: resuming ? await deps.checkpoint(record) : undefined,
      save: (checkpoint) => deps.saveCheckpoint(record, checkpoint),
    }, record)
    return entry.run = browserRun({
      ...driver,
      close: async () => {
        try {
          await driver.close()
        } finally {
          closing(entry)
        }
      },
    }, {
      credential: () => deps.credential(record),
      remember: (cookies) => remember(record, cookies),
      time,
      resumed: resuming,
      report: (stage) => fault(record, stage),
    })
  }

  let fund = async (entry: Entry) => {
    let { record } = entry
    let prior = record.increment
    if (prior?.held && prior.until > time.now()) return false
    if (prior?.held) {
      await invoice(record)
      record.billed = prior.total
    }
    if (prior && !prior.held && prior.until <= time.now()) {
      await invoice(record)
    }
    let increment = prior && !prior.held && prior.until > time.now() ? prior : {
      number: prior ? prior.number + 1 : 0,
      until: time.now() + BROWSER_INCREMENT,
    }
    record.increment = increment
    await save(record)
    await rearm()
    try {
      await deps.reserve(record, increment.number, increment.until)
    } catch (error) {
      if (error instanceof BrowserActionError) {
        await close(entry, 'budget', error.message)
      }
      throw error
    }
    increment.held = true
    await save(record)
    return true
  }

  let usable = async (entry: Entry, renew = true) => {
    let { record } = entry
    let now = time.now()
    let outcome = record.outcome ??
      (record.until != null && (record.until <= now || !entry.run)
        ? 'expired'
        : idleAt(entry) <= now
        ? 'idle'
        : undefined)
    if (outcome) {
      await close(entry, outcome)
      throw endedRun(outcome, record.refusal, record.next)
    }
    if (!await deps.allows(record)) {
      await close(entry, 'revoked')
      throw endedRun('revoked')
    }
    if (!renew) return entry.run
    if (entry.viewers.size || entry.run?.mode == 'person') {
      record.touched = now
    }
    let funded = record.until == null && await fund(entry)
    if (!entry.run) {
      await release(record)
      try {
        return await connect(entry, true)
      } catch (error) {
        await close(entry, 'failed')
        throw error
      }
    }
    if (funded) await entry.run.maintain()
    return entry.run
  }
  let send = (socket: Socket, value: Parameters<Socket['send']>[0]) => {
    try {
      socket.send(value)
      return true
    } catch {
      return false
    }
  }

  return {
    start: (lease, site, restore) =>
      serial(async () => {
        let last = await seen()
        if (
          last && last.record.ended == null && idleAt(last) > time.now() &&
          (last.record.until ?? Infinity) > time.now()
        ) {
          throw new BrowserActionError(
            'Connection busy. It already has an active browser. Use status or close with your existing run reference, or wait for that run to end before starting another.',
          )
        }
        if (last) await close(last, 'idle')
        if (!await deps.allows(lease)) {
          throw new BrowserActionError(
            'Access ended. This connection no longer grants browser access. Ask the person to check its grant in Connections.',
          )
        }
        let record: Receipt = {
          ...lease,
          site,
          started: time.now(),
          requests: 1,
          frames: 0,
          bytes: 0,
        }
        let entry: Entry = { record, viewers: new Set() }
        await save(record)
        active = entry
        try {
          await fund(entry)
          let run = await connect(entry, false)
          let cookies = restore ? await deps.remembered(lease) : undefined
          let restored = cookies ? await run.restore(cookies) : false
          if (cookies && !restored) {
            await forget(lease.revision)
            await rearm()
          }
          if (!restored) await signIn(entry, run)
          return { mode: run.mode, restored }
        } catch (error) {
          if (active === entry) await failedSignIn(entry, error)
          throw error
        }
      }),
    act: (who, id, action) =>
      serial(async () => {
        let entry = await seen()
        if (!entry || entry.record.id != id || !equal(entry.record, who)) {
          let last = await storage.get<EndedRun>(LAST)
          if (last?.id == id && equal(last, who)) {
            throw endedRun(last.outcome, last.refusal, last.next)
          }
          throw new BrowserActionError(
            'Run unavailable. No active browser matches this reference in this space and agent conversation. Use the space and run returned by browser_start in this conversation, or start a new browser.',
          )
        }
        let run = await usable(entry, action.kind != 'close')
        entry.record.requests++
        if (action.kind == 'close') {
          return { mode: 'closed', usage: await close(entry, 'closed') }
        }
        entry.record.touched = time.now()
        await save(entry.record)
        switch (action.kind) {
          case 'signIn': {
            return { mode: await signIn(entry, run!) }
          }
          case 'status':
            return { mode: run!.mode }
          default:
            return { ...await run!.act(action), mode: run!.mode }
        }
      }),
    watch: (who, id) =>
      serial(async () => {
        let entry = await seen()
        if (
          !entry || entry.record.id != id ||
          entry.record.person != who.person ||
          entry.record.space != who.space
        ) return new Response(null, { status: 404 })
        let run = (await usable(entry))!
        let { socket, answer } = deps.viewer()
        let viewer = crypto.randomUUID()
        let used = entry.record
        let queued = false
        let pending = false
        let wrote = (frame: Frame) => {
          if (queued) return
          if (!send(socket, frame.jpeg)) return
          queued = true
          used.frames++
          used.bytes += frame.jpeg.byteLength
        }
        let leave = () => {
          deps.hold(
            serial(async () => {
              if (active !== entry || !entry.viewers.delete(viewer)) return
              await run.leave(viewer)
              if (!entry.viewers.size) {
                used.touched = time.now()
                await save(used)
                await rearm()
              }
            }).catch(() => fault(used, 'unsubscribing a browser viewer')),
          )
        }
        socket.addEventListener('close', leave)
        socket.addEventListener('error', leave)
        socket.addEventListener('message', ({ data }) => {
          if (used.ended != null) return
          used.received = (used.received ?? 0) + 1
          let message = viewerMessage(data)
          if (!message) return
          if (message.kind == 'ack') {
            queued = false
            return
          }
          if (used.until != null && time.now() >= used.until) return
          if (pending && message.kind != 'back') {
            send(socket, JSON.stringify({ ready: true }))
            return
          }
          pending = true
          let work = message.kind == 'take'
            ? run.take(viewer)
            : message.kind == 'back'
            ? run.handBack(viewer)
            : run.input(viewer, message.input)
          deps.hold(
            work.then((accepted) => {
              if (!accepted && message.kind == 'back') {
                send(
                  socket,
                  JSON.stringify({
                    notice: 'Complete sign-in before handing back.',
                  }),
                )
              }
            }).catch(() => fault(used, 'relaying viewer input')).finally(() => {
              pending = false
              send(socket, JSON.stringify({ ready: true }))
            }),
          )
        })
        used.requests++
        entry.viewers.add(viewer)
        await run.join(viewer, {
          status: (status) => {
            send(socket, JSON.stringify({ status }))
            if (status.mode == 'closed') socket.close?.(1000)
          },
          frame: wrote,
        })
        return answer
      }),
    revoke: (revision) =>
      serial(async () => {
        let entry = await seen()
        if (entry?.record.revision == revision) await close(entry, 'revoked')
        await forget(revision)
        await rearm()
      }),
    forget: (revision) =>
      serial(async () => {
        await seen()
        await forget(revision)
        await rearm()
      }),
    alarm: () =>
      serial(async () => {
        let entry = await seen()
        let saved = await remembered()
        if (saved && saved.until <= time.now()) await forget(saved.revision)
        if (entry) {
          try {
            await usable(entry)
          } catch (error) {
            if (!(error instanceof BrowserActionError)) throw error
          }
        }
        await rearm()
      }),
  }
}
