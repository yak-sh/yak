/**
 * What the kernel alone asks a space's object about its store: that something
 * a conversation waited on is ready, that what a subscription watches or a
 * seat moved, and the platform's admin's reads and writes. The object checks
 * the kernel's word before any of them (./operator-seat.ts `kernelOnly`).
 *
 * @module
 */
import type { queryMemory } from '@yaks/durable-object'
import type { Comp } from '@yaks/graph'
import { constrained } from '@yaks/api/log'
import { HEARD } from '@yaks/store/door'
import { refusing, stopped } from '@yaks/workerd/defects'
import { WORKER_VERSION } from '@yaks/workerd/worker-version'
import { GRAPH, type Graphed, PACE } from './operator-graph.ts'
import { READY, SEATED } from './operator-seat.ts'
import type { OperatorStore } from './operator-store.ts'

/** What an object lends its kernel's door. */
export type KernelDoor = {
  open: () => Promise<{
    store: OperatorStore
    door: { reseat: () => unknown }
  }>
  /** the alarm its last write armed */
  armed: () => Promise<void> | undefined
  arm: (at: number) => unknown
  /** bounds what the admin's reads hold in memory */
  reads: ReturnType<typeof queryMemory>
  /** the version the object runs, which can be older than the one deployed */
  version?: string
  /** how long rows copied in should wait before more of them, in ms */
  pace?: () => number
}

let done = (status = 204) => new Response(null, { status })

let ready = async (request: Request, { open, armed }: KernelDoor) => {
  let { on, person } = await request.json() as {
    on: 'machine' | 'funds'
    person?: string
  }
  let { store } = await open()
  let { resumeWaiting } = await import('./operator-wait.ts')
  await resumeWaiting(store.g, on, { person })
  await armed()
  return done()
}

// An app a subscription watches committed: each subscription over the space
// looks again a beat later. Nobody watching is said with 410, so the app
// stops telling.
let heard = async (_: Request, { open, arm }: KernelDoor) => {
  let { store } = await open()
  let { heard } = await import('./operator-schedules.ts')
  let at = await heard(store, false)
  if (at != null) await arm(at)
  return done(at == null ? 410 : 204)
}

// A seat in the space moved (@yaks/directory/seats-effects): what reads its
// members looks again, and each page's socket holds its person's seat as it is
// now. A socket never reads its seat on a frame, so this is how one taken
// away closes it.
let seated = async (_: Request, { open, arm }: KernelDoor) => {
  let { store, door } = await open()
  let { heard } = await import('./operator-schedules.ts')
  let [at] = await Promise.all([heard(store, false), door.reseat()])
  if (at != null) await arm(at)
  return done()
}

// A query, or bundles applied as the admin, through the store's own rules,
// journal and trash.
let graphed = async (
  request: Request,
  { open, reads, version, pace }: KernelDoor,
) => {
  let headers = version ? { [WORKER_VERSION]: version } : undefined
  let asked = await request.json() as Graphed
  let { store: { g } } = await open()
  try {
    // The components and properties it declares, for rows bound for it.
    if (asked.words) {
      let { vocab } = g
      return Response.json({
        $defs: Object.fromEntries(vocab.comps.map((c) => [c, {
          component: true,
          properties: Object.fromEntries(
            vocab.props(c).map((p) => [
              p,
              vocab.prop(c, p)?.computed ? { computed: true } : {},
            ]),
          ),
        }])),
      })
    }
    if (asked.bundles && asked.carried) {
      // Rows copied from another graph keep their own created, updated and
      // mark stamps (@yaks/graph README, "Trusted server code may correct
      // metadata"). Nor are they news here: a comment counts as told, so no
      // agent is started for it, and a task wears `carried`, so the Operator
      // does not take it up unasked, now or once it is ready.
      // A task assigned to someone is told at the moment its assignment was
      // written here, so the assignee is not knocked about a move. A later
      // reassignment bumps `updated`, which no longer matches, and is news.
      let rows = asked.bundles.map((b) => {
        if (b.comment) {
          return { ...b, notified: { at: (b.created as Comp | undefined)?.at } }
        }
        if (!b.task) return b
        let upd = b.updated as Comp | undefined
        let wrote = upd?.by ? upd : b.created as Comp | undefined
        return {
          ...b,
          carried: {},
          ...(b.filed as Comp | undefined)?.assignee
            ? { notified: { at: wrote?.at } }
            : {},
        }
      })
      let applied = await g.apply(rows, {
        trusted: true,
        stamp: false,
        check: asked.check,
      })
      // A rehearsal's rows are written and rolled back, so they count too.
      let wait = pace?.() ?? 0
      return Response.json(
        applied,
        wait ? { headers: { [PACE]: String(wait) } } : undefined,
      )
    }
    if (asked.bundles) {
      let by = { by: asked.by }
      // A step, or a subscription that wants rows themselves, is the system's
      // to write (./graph.ts `carrying`), which the
      // platform's admin does here, in a batch of nothing else.
      let steps = asked.bundles.length > 0 &&
        asked.bundles.every((b) =>
          ('step' in b || (b.watch as Comp | undefined)?.carry === true) &&
          Object.keys(b).every((k) =>
            ['entity', 'doc', ...'step' in b ? ['step'] : ['wake', 'watch']]
              .includes(k)
          )
        )
      return Response.json(
        await g.apply(
          asked.bundles.map((b) => ({ ...b, $actor: by })),
          { check: asked.check, ...steps ? { trusted: true } : {} },
        ),
      )
    }
    let { parse, whole } = await import('@yaks/query')
    let { aggregate, reduced } = await import('@yaks/graph/read')
    let line = whole(asked.q ?? '')
    let op = aggregate(parse(line))
    return await reads(
      async () =>
        Response.json(
          op ? reduced(op, await g.rows(line)) : await g.read(line),
          { headers },
        ),
      { admission: 'page', signal: request.signal },
    )
  } catch (error) {
    if (stopped(error)) throw error
    // A constraint the admin's bundles broke is theirs to mend, as at
    // `/apply` (@yaks/api/log `constrained`).
    return Response.json({
      error: 'Refused',
      message: error instanceof Error ? error.message : String(error),
    }, { status: refusing(constrained(error), { request: 'operator graph' }) })
  }
}

let DOORS: Record<
  string,
  (request: Request, lent: KernelDoor) => Promise<Response>
> = { [READY]: ready, [HEARD]: heard, [SEATED]: seated, [GRAPH]: graphed }

/** The answer to one of these, nothing for any other request. */
export let kernelDoor = async (
  request: Request,
  lent: KernelDoor,
): Promise<Response | undefined> => {
  if (request.method != 'POST') return
  let { pathname } = new URL(request.url)
  if (Object.hasOwn(DOORS, pathname)) {
    return await DOORS[pathname](request, lent)
  }
}
