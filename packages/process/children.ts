// Child stacks as processes: one process per child, answering on a Unix socket,
// started by the first request and stopped once it is idle. This is the loan
// @yaks/host/children describes (that package depends on this one, so the
// shape is met here rather than imported).
//
// Several processes of the parent lend the same children: its web forwards
// requests, its worker runs the looks. So nothing they must agree on is kept in
// memory. A child is one entity, `stack{kind, name}` beside its `service`, its
// `process` and one `wake`:
//
// - while the child is up, `wake.at` is when it will have been idle long
//   enough, and requests push it forward;
// - while it is down, `wake.at` is when its own graph next has something due,
//   or absent.
//
// Either way the wake firing means one thing, look at this child ({@link look}),
// and a parent that was down looks as soon as it is back. Every start and stop
// is a write guarded by the `wake.at` it read, so of two processes deciding at
// once, one is refused as stale and reads again.
//
// Whether a child is up is asked of its socket, never read from its row: the
// process that started it may be gone, and with it whoever would have recorded
// its exit.
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { Stale } from '@yaks/graph/errors'
import { type Clock, sleep, system } from '@yaks/fp'
import { line } from '@yaks/query'
import { EXIT, PROCESS, SERVICE, STACK } from './comp.ts'
import { type Machine, machine, Unreached } from './machine.ts'
import type { Spec } from './run.ts'

/** How a host's children are run. */
export type Options = {
  /** how long a child goes without a request before it is stopped, in
   * milliseconds (default five minutes); a stop may come after three quarters
   * of it, since not every request is recorded */
  idle?: number
  /** how long a child has to start answering, in milliseconds (default 30
   * seconds), before it is killed and started again */
  birth?: number
  /** where the children's sockets, pidfiles and output are kept (default where
   * every process this package starts keeps them) */
  dir?: string
  /** the time, and the timer waits are kept on */
  clock?: Clock
  /** what starts, asks after, signals and reaches a process */
  machine?: Machine
}

/** What this needs of the host lending its children. */
export type Parent = {
  graph: Pick<Graph, 'read' | 'apply' | 'get'>
  config: { stacks?: Readonly<Record<string, unknown>> }
  /** the command that serves one of the config's stacks on a socket */
  serves?: (kind: string, name: string, socket: string) => Promise<Spec>
  report?: (
    error: unknown,
    context?: { tags?: Record<string, string> },
  ) => unknown
}

/** A door onto one child. */
export type Door = {
  fetch: (
    request: Request,
    init?: Pick<RequestInit, 'signal'>,
  ) => Promise<Response>
  /** end the child, if it is up, and settle once it is gone */
  stop: () => Promise<void>
}

/** The children of one host. */
export type Kept = {
  child: (kind: string, name: string) => Door
  /** look at a child whose wake fired: start it when it is down, and stop it
   * when it is up with nothing to do */
  look: (eid: Eid) => Promise<void>
}

type Wake = { at?: string | null }
type Row = Bundle & {
  stack?: { kind: string; name: string }
  process?: { pid?: number | null }
  wake?: Wake
}

// How often a child that is starting or stopping is asked after.
let BEAT = 50
// How long whoever watches a process has to record that it ended.
let RECORD = 1000

let iso = (ms: number) => new Date(ms).toISOString()

/** Run `parent`'s child stacks as processes. */
export let children = (parent: Parent, options: Options = {}): Kept => {
  let { idle = 300_000, birth = 30_000, clock = system } = options
  let on = options.machine ?? machine({ dir: options.dir })
  let { graph } = parent
  let eids = new Map<string, Eid>()
  // What this process last wrote `wake.at` as, by child: when to write again.
  let until = new Map<Eid, number>()
  let starting = new Map<Eid, Promise<void>>()

  let named = async (kind: string, name: string): Promise<Eid> => {
    let key = `${kind}/${name}`
    let known = eids.get(key)
    if (known) return known
    if (!Object.hasOwn(parent.config.stacks ?? {}, kind)) {
      throw new Error(`this config has no stacks.${kind}`)
    }
    let [row] = await graph.read(
      line`.${STACK}.kind=${kind}&.${STACK}.name=${name}`,
    )
    // The eid is derived from the two, so two writers make one entity.
    row ??= (await graph.apply([{
      entity: { eid: '$stack' },
      [STACK]: { kind, name },
    }]))[0]
    eids.set(key, row.entity.eid)
    return row.entity.eid
  }

  let rowOf = async (eid: Eid): Promise<Row> =>
    ((await graph.get([eid]))[0] ?? { entity: { eid } }) as Row

  // Move a child's wake, unless it moved since `row` was read. True when this
  // write is the one that stood.
  let claim = async (row: Row, at: number | null, more = {}) => {
    let { eid } = row.entity
    try {
      await graph.apply([{
        entity: { eid },
        wake: { at: at == null ? null : iso(at) },
        ...more,
        $was: { wake: { at: token(row.wake?.at ?? null) } },
      }])
    } catch (error) {
      if (error instanceof Stale) return false
      throw error
    }
    return true
  }

  let start = async (eid: Eid) => {
    let from = clock.now()
    let ended: number | undefined
    let killed = false
    let tried = false
    while (!await on.reached(eid)) {
      let row = await rowOf(eid)
      let pid = row.process?.pid
      let now = clock.now()
      let late = now - from >= birth
      if (pid && await on.alive(eid, pid)) {
        // Another process of the parent started it, or it is winding down. One
        // that does neither in time is stuck; what it was doing is recorded in
        // its graph, for the next to take up.
        if (late) {
          if (killed) throw new Error(`stack ${eid} does not end`)
          killed = true
          from = now
          await on.signal(eid, pid, 'KILL')
        }
      } else if (
        // It ended just now, and its watcher has yet to say so: an exit
        // recorded later would land on the run that follows.
        pid && !row[EXIT] && now - (ended ??= now) < RECORD
      ) {
        // wait
      } else if (
        // Claimed by a process that has not launched it yet, or that died
        // before it could: then it is late, and launched here.
        !late && row[PROCESS] && !row[EXIT] && !pid &&
        Date.parse(row.wake?.at ?? '') > now
      ) {
        // wait
      } else if (late && tried) {
        throw new Error(
          `stack ${row.stack?.kind}/${row.stack?.name} did not start: ` +
            (await on.said(eid)).join('\n'),
        )
      } else {
        if (!tried) from = now
        tried = true
        await launch(row)
      }
      await sleep(BEAT, undefined, clock)
    }
  }

  let launch = async (row: Row) => {
    let { eid } = row.entity
    if (!row.stack) throw new Error(`${eid} is no stack`)
    if (!parent.serves) {
      throw new Error('this host was given no config file to serve stacks from')
    }
    let { kind, name } = row.stack
    let spec = await parent.serves(kind, name, await on.socket(eid))
    let command = [spec.command, ...spec.args ?? []].join(' ')
    let held = await claim(row, clock.now() + idle, {
      [SERVICE]: { command },
      [PROCESS]: { pid: null, command },
      [EXIT]: null,
    })
    if (held) await on.launch(graph, eid, spec)
  }

  let ensure = (eid: Eid): Promise<void> => {
    let work = starting.get(eid)
    if (!work) {
      starting.set(eid, work = start(eid).finally(() => starting.delete(eid)))
    }
    return work
  }

  // Say the child is in use. Written again only once a quarter of `idle` has
  // gone by, so a busy child costs a write a minute, not one a request.
  let used = async (eid: Eid) => {
    let at = clock.now() + idle
    if (at - (until.get(eid) ?? 0) < idle / 4) return
    until.set(eid, at)
    await graph.apply([{ entity: { eid }, wake: { at: iso(at) } }])
  }

  // Keep saying so for as long as an answer is still being given.
  let during = (eid: Eid): () => void => {
    let cancel = () => {}
    let over = false
    let again = () => {
      cancel = clock.after(idle / 2, () => {
        void used(eid).catch((error) =>
          parent.report?.(error, { tags: { step: 'child stack' } })
        ).finally(() => over || again())
      })
    }
    again()
    return () => {
      over = true
      cancel()
    }
  }

  let send = async (
    eid: Eid,
    request: Request,
    init?: Pick<RequestInit, 'signal'>,
  ): Promise<Response> => {
    let done = during(eid)
    let again = resent(request)
    try {
      for (;;) {
        await ensure(eid)
        try {
          if (request.headers.get('upgrade')?.toLowerCase() == 'websocket') {
            return await on.upgrade(eid, request, done)
          }
          return ending(await on.fetch(eid, again.request(), init), done)
        } catch (error) {
          // It was winding down, and closed its socket since it was asked
          // after. Nothing was sent, so the next one is started and sent it.
          if (!(error instanceof Unreached) || again.begun()) throw error
        }
      }
    } catch (error) {
      done()
      throw error
    }
  }

  // Rows of the child's own graph. One whose plugins lack the component asked
  // for refuses the query, and has none.
  let ask = async (eid: Eid, q: string): Promise<Bundle[]> => {
    let url = `http://stack/query?q=${encodeURIComponent(q)}`
    let answer = await on.fetch(eid, new Request(url))
    if (answer.status == 400) {
      await answer.body?.cancel()
      return []
    }
    if (!answer.ok) {
      throw new Error(`stack ${eid} answered ${answer.status} to ${q}`)
    }
    return await answer.json()
  }

  // When the child's graph next has something due: Infinity for never, 0 for
  // work under way. A run nobody took up while the child was up is one it has
  // no code for, so it keeps nothing awake.
  let next = async (eid: Eid): Promise<number> => {
    let now = iso(clock.now())
    let soonest = async (prop: string, more = '') => {
      let [comp, name] = prop.split('.')
      let [row] = await ask(
        eid,
        `.${prop}>"${now}"${more}&.order=${prop}&.limit=1`,
      )
      let at = (row?.[comp] as Record<string, unknown> | undefined)?.[name]
      return typeof at == 'string' ? Date.parse(at) : Infinity
    }
    let pending = '&.effect.state=pending'
    if (await soonest('effect.lease_expiry', pending) < Infinity) return 0
    return Math.min(
      ...await Promise.all([
        soonest('wake.at'),
        soonest('snoozed.until'),
        soonest('effect.next', pending),
      ]),
    )
  }

  return {
    child: (kind, name) => ({
      fetch: async (request, init) => {
        let eid = await named(kind, name)
        await used(eid)
        return await send(eid, request, init)
      },
      stop: async () => {
        let eid = await named(kind, name)
        let pid = (await rowOf(eid)).process?.pid
        if (!pid || !await on.reached(eid)) return
        await on.signal(eid, pid, 'TERM')
        let by = clock.now() + birth
        while (await on.alive(eid, pid)) {
          if (clock.now() >= by) await on.signal(eid, pid, 'KILL')
          await sleep(BEAT, undefined, clock)
        }
      },
    }),
    look: async (eid) => {
      let row = await rowOf(eid)
      // A request or another process moved the wake since it fired.
      if (!row.stack || row.wake?.at) return
      let pid = row.process?.pid
      if (!await on.reached(eid)) return await ensure(eid)
      // One still coming up has no pid to stop yet.
      let due = pid ? await next(eid) : 0
      // Stopping it costs a start, so one due again soon stays up.
      if (due < clock.now() + idle) {
        await claim(row, clock.now() + idle)
        return
      }
      if (await claim(row, due == Infinity ? null : due)) {
        await on.signal(eid, pid!, 'TERM')
      }
    },
  }
}

// A request that can be sent again for as long as none of its body was read:
// each send reads the one body through a stream of its own.
let resent = (request: Request) => {
  let reader = request.body?.getReader()
  let begun = false
  return {
    begun: () => begun,
    request: () =>
      !reader ? request : new Request(request, {
        body: new ReadableStream<Uint8Array>({
          pull: async (out) => {
            begun = true
            let part = await reader.read()
            if (part.done) out.close()
            else out.enqueue(part.value)
          },
          cancel: (reason) => begun ? reader.cancel(reason) : undefined,
        }, { highWaterMark: 0 }),
        duplex: 'half',
      } as RequestInit),
  }
}

// An answer that says when its body has been given, or given up on.
let ending = (answer: Response, done: () => void): Response => {
  if (!answer.body) {
    done()
    return answer
  }
  let reader = answer.body.getReader()
  let body = new ReadableStream<Uint8Array>({
    pull: async (out) => {
      try {
        let part = await reader.read()
        if (!part.done) return out.enqueue(part.value)
        done()
        out.close()
      } catch (error) {
        done()
        out.error(error)
      }
    },
    cancel: (reason) => {
      done()
      return reader.cancel(reason)
    },
  }, { highWaterMark: 0 })
  return new Response(body, answer)
}
