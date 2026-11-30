import type { Socket as Wire } from '@yaks/api'

type Socket = Wire<string | Uint8Array>
import {
  BrowserActionError,
  browserRun,
  type Frame,
  type Run,
} from '@yaks/browser'
import type { Cookie, Credential, Site } from '@yaks/browser/site'
import { type Clock, type Hold, locks, system } from '@yaks/fp'
import { browserDollars } from './meter.ts'
import {
  type Command,
  type Lease,
  type Principal,
  type Usage,
  viewerMessage,
} from './managed-browser-wire.ts'

/** Reserve at most this much browser time, including time waiting for a person. */
export let BROWSER_LIMIT: number = 3 * 60_000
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
  remembered(lease: Lease): Promise<Cookie[] | undefined>
  remember(lease: Lease, cookies: Cookie[]): Promise<number | undefined>
  forget(revision: string): Promise<void>
  reserve(lease: Lease): Promise<void>
  settle(lease: Lease, usage: Usage): Promise<void>
  open(
    lease: Lease,
    site: Site,
    opened: (id: string, at: number) => Promise<void>,
  ): Promise<Parameters<typeof browserRun>[0]>
  release(remote: string): Promise<void>
  viewer(): { socket: Socket; answer: Response }
}

type Receipt = Lease & {
  started: number
  browserAt?: number
  remote?: string
  requests: number
  received?: number
  frames: number
  bytes: number
  ended?: number
  released?: boolean
  outcome?: string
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

type EndedRun = Principal & { id: string; outcome: string }

let endedReasons: Record<string, string> = {
  expired:
    'Browser expired. The run reached its time limit. Start a new browser if you still need one.',
  revoked:
    'Access ended. This connection no longer allows the run. Ask the person to check its grant in Connections before starting another browser.',
  failed:
    'Browser closed. The run failed to open or sign in. Check the connection in Connections before starting another browser.',
}

let endedRun = (outcome: string) =>
  new BrowserActionError(
    endedReasons[outcome] ??
      'Browser closed. The run has ended. Start a new browser if you still need one.',
  )

export let managedBrowser = (deps: BrowserDeps): ManagedBrowser => {
  let time = deps.time ?? system
  let { storage } = deps
  let lock = locks(time)
  let serial = <T>(work: () => Promise<T>) => lock(KEY, work)
  let active: { record: Receipt; run?: Run } | undefined
  let seen = async (): Promise<typeof active> =>
    active ??
      await storage.get<Receipt>(KEY).then((record) =>
        record && (active = { record })
      )
  let save = (record: Receipt) => storage.put(KEY, record)
  let fault = (record: Receipt, stage: string) => deps.report(record, stage)

  let remembered = () => storage.get<SavedSignIn>(SAVED)
  let rearm = async () => {
    let saved = await remembered()
    let next = Math.min(
      active?.record.until ?? Infinity,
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
  let remember = async (lease: Lease, cookies: Cookie[]) => {
    let until = await deps.remember(lease, cookies)
    if (until == null) return
    await storage.put(SAVED, { revision: lease.revision, until })
    await rearm()
  }

  let close = async (entry: NonNullable<typeof active>, outcome: string) => {
    let { record, run } = entry
    if (record.ended == null) {
      record.ended = time.now()
      record.outcome = outcome
      await save(record)
    }
    if (!record.released) {
      await run?.close().catch(() => fault(record, 'closing the controller'))
      if (record.remote) await deps.release(record.remote)
      record.released = true
      await save(record)
    }
    let ended = Math.min(record.ended, record.until)
    let browserMs = record.browserAt == null
      ? 0
      : Math.max(0, ended - record.browserAt)
    let relayMs = Math.max(0, ended - record.started)
    let usage = {
      browserMs,
      relayMs,
      requests: record.requests,
      received: record.received ?? 0,
      frames: record.frames,
      bytes: record.bytes,
      dollars: managedBrowserDollars(
        browserMs,
        relayMs,
        record.requests,
        record.received,
      ),
      outcome: record.outcome ?? outcome,
    }
    await deps.settle(record, usage)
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
      } satisfies EndedRun,
    )
    await storage.delete(KEY)
    active = undefined
    await rearm()
    return usage
  }

  let closing = (entry: NonNullable<typeof active>, outcome: string) => {
    if (entry.record.ended != null) return
    deps.hold(
      serial(async () => {
        if (active === entry) await close(entry, outcome)
      })
        .catch(() =>
          fault(entry.record, 'reconciling a closed managed browser')
        ),
    )
  }

  let usable = async (entry: NonNullable<typeof active>) => {
    let { record, run } = entry
    if (record.ended != null || !run || time.now() >= record.until) {
      let usage = await close(
        entry,
        time.now() >= record.until ? 'expired' : 'closed',
      )
      throw endedRun(usage.outcome)
    }
    if (!await deps.allows(entry.record)) {
      await close(entry, 'revoked')
      throw endedRun('revoked')
    }
    return run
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
          last && last.run && last.record.ended == null &&
          time.now() < last.record.until
        ) {
          throw new BrowserActionError(
            'Connection busy. It already has an active browser. Use status or close with your existing run reference, or wait for that run to end before starting another.',
          )
        }
        if (last) await close(last, 'expired')
        if (!await deps.allows(lease)) {
          throw new BrowserActionError(
            'Access ended. This connection no longer grants browser access. Ask the person to check its grant in Connections.',
          )
        }
        let record: Receipt = {
          ...lease,
          started: time.now(),
          requests: 1,
          frames: 0,
          bytes: 0,
        }
        let entry: NonNullable<typeof active> = { record }
        await save(record)
        active = entry
        await rearm()
        try {
          await deps.reserve(lease)
          let driver = await deps.open(lease, site, async (remote, at) => {
            if (record.ended != null) {
              throw new Error('The browser allocation arrived after close')
            }
            record.remote = remote
            record.browserAt = at
            await save(record)
          })
          entry.run = browserRun({
            ...driver,
            // Closing a disconnected controller also reconciles the receipt.
            close: () => {
              closing(entry, 'closed')
              return Promise.resolve()
            },
          }, {
            credential: () => deps.credential(lease),
            remember: (cookies) => remember(lease, cookies),
            time,
            report: (stage) => fault(record, stage),
          })
          let cookies = restore ? await deps.remembered(lease) : undefined
          let restored = cookies ? await entry.run.restore(cookies) : false
          if (cookies && !restored) {
            await forget(lease.revision)
            await rearm()
          }
          return { mode: entry.run.mode, restored }
        } catch (error) {
          await close(entry, 'failed')
          throw error
        }
      }),
    act: (who, id, action) =>
      serial(async () => {
        let entry = await seen()
        if (!entry || entry.record.id != id || !equal(entry.record, who)) {
          let last = await storage.get<EndedRun>(LAST)
          if (last?.id == id && equal(last, who)) throw endedRun(last.outcome)
          throw new BrowserActionError(
            'Run unavailable. No active browser matches this reference in this space and agent conversation. Use the space and run returned by browser_start in this conversation, or start a new browser.',
          )
        }
        let run = await usable(entry)
        entry.record.requests++
        switch (action.kind) {
          case 'close':
            return { mode: 'closed', usage: await close(entry, 'closed') }
          case 'signIn': {
            let mode = await run.signIn()
            if (mode == 'closed') {
              await close(entry, 'failed')
              throw endedRun('failed')
            }
            return { mode }
          }
          case 'status':
            return { mode: run.mode }
          default:
            return { mode: run.mode, ...await run.act(action) }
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
        let run = await usable(entry)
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
            run.leave(viewer).catch(() =>
              fault(used, 'unsubscribing a browser viewer')
            ),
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
          if (time.now() >= used.until) return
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
        if (
          entry &&
          (!entry.run || entry.record.ended != null ||
            entry.record.until <= time.now())
        ) {
          await close(entry, 'expired')
        } else await rearm()
      }),
  }
}
