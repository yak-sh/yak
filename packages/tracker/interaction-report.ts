import { holding } from '@yaks/blob/stream'
import { derivedEid, minted } from '@yaks/graph/identity'
import type { Bundle } from '@yaks/graph'
import {
  type Batch,
  type Busy,
  DEVICES,
  interactionName,
  interactionRows,
  MAX_MS,
  MAX_POINTS,
  type Move,
  type Navigation,
  NAVIGATION_DETAILS,
  type Open,
  OPEN_SOURCES,
  openMilestones,
  openName,
  type Point,
  settledName,
  type Waited,
} from '@yaks/timing/interaction'
import { capture, type Context, type Sink } from './report.ts'
import { rayOf } from '@yaks/trace/browser'

/** What a host names of its pages: only these code coordinates are ever kept
 * (@yaks/platform/interaction is yaks.app's). */
export type Names = {
  /** the view an address names */
  pageKind: (path: string, app?: boolean) => string
  interactionPage: (page: string) => boolean
  interactionTarget: (target: string) => boolean
  /** a form's route, where it is one that may be kept */
  loginForm: (path: unknown) => string | undefined
  /** how long a point may take before it is slow */
  budgetOf: (target: string) => number
  /** the points answered behind what the page already shows */
  ANSWERS: Record<string, number>
  reloading: (target: string) => boolean
  /** the cause of a reload nobody chose */
  unexpected: (target: string) => string | null
}

let MAX_BODY = 8192
let OBJECT = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value == 'object' && !Array.isArray(value)
let duration = (n: unknown): n is number =>
  typeof n == 'number' && n >= 0 && n <= MAX_MS
let milestone = (n: unknown): n is number | null => n === null || duration(n)

// Each timestamp the browser gave, kept on its own: WebKit omits some, and
// one missing never loses the rest.
let navigationOf = (value: unknown): Navigation | undefined => {
  if (!OBJECT(value)) return
  let navigation: Navigation = {}
  for (let key of NAVIGATION_DETAILS) {
    let n = value[key]
    if (duration(n)) navigation[key] = n
  }
  return Object.keys(navigation).length ? navigation : undefined
}

let STAGE = /^[a-z]{1,16}$/

// At most eight stages, each a name and when it was reached.
let stagesOf = (value: unknown): Record<string, number> | undefined => {
  if (!OBJECT(value)) return
  let named = Object.entries(value)
  if (
    !named.length || named.length > 8 ||
    !named.every(([name, at]) => STAGE.test(name) && duration(at))
  ) return
  return Object.fromEntries(named) as Record<string, number>
}

// When the bootstrap reached each stage, as a line, in order.
let stagesLine = (stages: Record<string, number>) =>
  Object.entries(stages).sort(([, a], [, b]) => a - b)
    .map(([name, at]) => `${name} ${Math.round(at)}`).join('; ')
let PATH = /^\/[^\s]{0,511}$/

// The page left, as its kind: the path it came as is never kept.
let leftFor = (path: string, names: Names) => {
  let [pathname, query] = path.split('?')
  return names.pageKind(pathname, query == 'app')
}
let FILE = /^[\w.-]{1,64}$/

// At most three files, each a name and its times, or none at all.
let waitedOf = (value: unknown): Waited[] | undefined => {
  if (!Array.isArray(value) || !value.length || value.length > 3) return
  let files = value.map((file): Waited | undefined => {
    if (!OBJECT(file)) return
    let { name, start, worker, end, bytes } = file
    if (
      typeof name != 'string' || !FILE.test(name) || !duration(start) ||
      !duration(worker) || !duration(end) ||
      !Number.isSafeInteger(bytes) || (bytes as number) < 0
    ) return
    return { name, start, worker, end, bytes: bytes as number }
  })
  if (files.every((f) => f != null)) return files
}

// What a slow open waited on, as a line: each file, when it was asked for
// and arrived, when its service worker took it, and its bytes.
let waitedLine = (files: Waited[]) =>
  files.map(({ name, start, worker, end, bytes }) =>
    `${name} ${Math.round(start)}→${Math.round(end)} ms${
      worker ? ` (worker ${Math.round(worker)})` : ''
    } ${bytes} B`
  ).join('; ')

// A part's path, its last steps of tag and first class (open-script.ts
// `settleProgram`): never a word of the page's own.
let PART = /^>?[a-z][\w-]*(\.[\w-]+)?(:\d+)?(>[a-z][\w-]*(\.[\w-]+)?(:\d+)?)?$/

// At most five moves, each when, which part and by how far.
let movesOf = (value: unknown): Move[] | undefined => {
  if (!Array.isArray(value) || !value.length || value.length > 5) return
  let moves = value.map((move): Move | undefined => {
    if (!OBJECT(move)) return
    let { at, what, by } = move
    if (
      !duration(at) || typeof what != 'string' || what.length > 96 ||
      !PART.test(what) || !duration(by)
    ) return
    return { at, what, by }
  })
  if (moves.every((m) => m != null)) return moves
}

// The parts that moved after the first paint, as a line.
let movesLine = (moves: Move[]) =>
  moves.map(({ at, what, by }) =>
    `${what} ${Math.round(by)} px at ${Math.round(at)} ms`
  )
    .join('; ')

let INVOKER = /^[a-z-]{1,24}$/
let count = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) > 0

// The long frames before usable, with at most three of their scripts.
let busyOf = (value: unknown): Busy | undefined => {
  if (!OBJECT(value)) return
  let { frames, total, blocking, scripts } = value
  if (
    !count(frames) || !duration(total) || !duration(blocking) ||
    !Array.isArray(scripts) || scripts.length > 3
  ) return
  let named = scripts.map((script) => {
    if (!OBJECT(script)) return
    let { name, invoker, ms } = script
    if (
      typeof name != 'string' || name && !FILE.test(name) ||
      typeof invoker != 'string' || !INVOKER.test(invoker) || !duration(ms)
    ) return
    return { name, invoker, ms }
  })
  if (named.every((s) => s != null)) {
    return { frames, total, blocking, scripts: named }
  }
}

// What held the main thread, as a line: the long frames, then each of the
// longest scripts in them, its file (the page's own for an inline one) and
// how it was invoked.
let busyLine = ({ frames, total, blocking, scripts }: Busy) =>
  [
    `${frames} long frames ${Math.round(total)} ms (${
      Math.round(blocking)
    } blocking)`,
    ...scripts.map(({ name, invoker, ms }) =>
      `${name || 'page'} ${invoker} ${Math.round(ms)} ms`
    ),
  ].join('; ')

let opening = (value: unknown, names: Names): Open | undefined => {
  if (!OBJECT(value)) return
  let {
    source,
    picture,
    device,
    installed,
    paint,
    usable,
    settled,
    moved,
    server,
    estimated,
    controlled,
    stage,
    left,
    hidden,
    headStart,
    head,
    from,
    parsed,
    frame,
    unseen,
    gateway,
    bytes,
  } = value as Partial<Open>
  if (
    !source || !OPEN_SOURCES.includes(source) ||
    !device || !DEVICES.includes(device) ||
    typeof picture != 'boolean' ||
    source != 'push' && picture != (source == 'picture' || source == 'shell') ||
    typeof installed != 'boolean' || typeof estimated != 'boolean' ||
    controlled != null && typeof controlled != 'boolean' ||
    stage != null && !(typeof stage == 'string' && STAGE.test(stage)) ||
    left != null && typeof left != 'boolean' ||
    hidden != null && typeof hidden != 'boolean' ||
    unseen != null && typeof unseen != 'boolean' ||
    headStart != null && !duration(headStart) ||
    head != null && !duration(head) ||
    from != null && !(typeof from == 'string' && PATH.test(from)) ||
    parsed != null && !duration(parsed) || frame != null && !duration(frame) ||
    gateway != null && !duration(gateway) ||
    bytes != null && !(Number.isSafeInteger(bytes) && bytes >= 0) ||
    !milestone(paint) || !milestone(usable) || !milestone(server) ||
    settled !== undefined && !milestone(settled) ||
    moved != null && !Number.isSafeInteger(moved) ||
    paint != null && usable != null && usable < paint ||
    paint != null && settled != null && settled < paint
  ) return
  let navigation = navigationOf(value.navigation)
  let ray = rayOf(value.ray)
  let waited = waitedOf(value.waited)
  let busy = busyOf(value.busy)
  let moves = movesOf(value.moves)
  let stages = stagesOf(value.stages)
  return {
    source,
    picture,
    device,
    installed,
    paint,
    usable,
    ...settled === undefined ? {} : { settled },
    ...moved ? { moved } : {},
    ...moves ? { moves } : {},
    server,
    estimated,
    ...controlled == null ? {} : { controlled },
    ...navigation ? { navigation } : {},
    ...ray ? { ray } : {},
    ...stage == null ? {} : { stage },
    ...stages ? { stages } : {},
    ...left ? { left } : {},
    ...hidden ? { hidden } : {},
    ...headStart == null ? {} : { headStart },
    ...head == null ? {} : { head },
    ...from == null ? {} : { from: leftFor(from, names) },
    ...parsed == null ? {} : { parsed },
    ...frame == null ? {} : { frame },
    ...unseen ? { unseen } : {},
    ...gateway == null ? {} : { gateway },
    ...bytes == null ? {} : { bytes },
    ...waited ? { waited } : {},
    ...busy ? { busy } : {},
  }
}

let point = (value: unknown, names: Names): Point | undefined => {
  if (!OBJECT(value)) return
  let { page, target, ms, input, server, script, render } = value
  if (
    typeof page != 'string' || !names.interactionPage(page) ||
    typeof target != 'string' || !names.interactionTarget(target) ||
    !duration(ms) || !duration(input) || !duration(server) ||
    !duration(script) || !duration(render) ||
    Math.abs(ms - input - server - script - render) > 1
  ) return
  let ray = rayOf(value.ray)
  let navigation = navigationOf(value.navigation)
  let { gateway, destination, settled, moved } = value
  let held = duration(settled) && settled >= ms ? settled : undefined
  let moves = held != null && count(moved) ? movesOf(value.moves) : undefined
  let form = target == 'submit' && names.loginForm(value.form)
  return {
    page,
    target,
    ms,
    input,
    server,
    script,
    render,
    ...ray ? { ray } : {},
    ...form ? { form } : {},
    ...form && typeof destination == 'string' &&
        names.interactionPage(destination)
      ? { destination }
      : {},
    ...navigation ? { navigation } : {},
    ...duration(gateway) ? { gateway } : {},
    ...held == null ? {} : { settled: held },
    ...held != null && count(moved) ? { moved } : {},
    ...moves ? { moves } : {},
  }
}

let batch = (
  value: unknown,
  now: number,
  opened: boolean,
  names: Names,
): Batch | undefined => {
  if (!OBJECT(value)) return
  let { id, at, points } = value
  if (
    typeof id != 'string' || id.length != 36 || !minted(id) ||
    typeof at != 'number' || !Number.isSafeInteger(at) ||
    at > now + 10 * 60_000 ||
    now - at > (opened ? 24 * 60 : 10) * 60_000 ||
    !Array.isArray(points) || points.length > MAX_POINTS
  ) return
  if (opened && !points.length) {
    let open = opening(value.open, names)
    if (open) return { id, at, points: [], open }
  }
  if (!points.length || value.open != null) return
  let safe = points.map((p) => point(p, names))
  if (safe.every((p) => p != null)) return { id, at, points: safe }
}

// A sample past its budget is slow: a warning, which the tracker files under
// no bug and the daily digest's chart counts, however far past it. One
// visitor's sample is their phone and their network as much as the site: a
// sample past twice its budget filed a bug for a 113 ms press and a 2.2 s
// phone paint alike, and over two weeks 51 such bugs stood open with no
// defect behind them (T-7711). The digest's table of each kind's samples is
// where a page that got slower shows. A server's own slowness is its own
// report (Slow turn, Slow redirect, Scan, the deadline).
let SLOW_LEVEL: Context['level'] = 'warning'

type Reporting = {
  names: Names
  sink: Sink
  now?: () => number
  commit?: string
  environment?: Context['environment']
  opened?: { page: string; person?: string | null }
  /** The app a report came from, as `space/app`: a slow app page is one
   * app's, and only its name says which. */
  app?: string
  failed: (error: unknown) => void
}

// Grade a direct open from its document request: a cold page's from the
// network, a picture's from the worker's cache. The timing rows still count
// everything since navigation began. Before the request, the browser's own
// work, none of the site's, took up to 1.2 s of a desktop picture open whose
// picture then painted in 270 ms.
// A redirect is graded from the final request too: its interval holds the
// first hop's name lookup and connection, which the browser never tells apart
// from the hop's answer, and took 5.5 s of a /manage → /login open the edge
// redirected in 2 ms. The edge judges each redirect's own time instead
// (workers/yak/front `slowRedirect`). A service worker can do platform work
// before the request, and a prerender's times start before anyone asked.
let requestOffset = (open: Open): number => {
  let nav = open.navigation
  if (open.source == 'prerender' || nav?.workerStart !== 0) return 0
  let { requestStart, responseStart } = nav
  let first = open.paint ?? open.usable
  return requestStart && responseStart != null && first != null &&
      (nav.fetchStart ?? 0) <= requestStart && requestStart <= responseStart &&
      responseStart <= first
    ? requestStart
    : 0
}

// The wait for the page a milestone waits on that the server did not spend:
// the round trips between the visitor and the edge before the first byte,
// and, for a cold document, the body's way down after it. A page is sent
// whole once its headers say the server's time, so every byte after the
// first is the link's. A picture paints from the phone and waits on no page;
// it is usable once the page its bootstrap asked for arrives. Known only
// when the answer said the server's time.
let networkWait = (open: Open, milestone: string): number | undefined => {
  if (open.server == null || open.gateway == null) return
  if (open.picture) {
    return milestone == 'usable' ? open.server - open.gateway : undefined
  }
  let { responseStart, responseEnd } = open.navigation ?? {}
  let body = responseStart != null && responseEnd != null
    ? Math.max(0, responseEnd - responseStart)
    : 0
  return open.server - open.gateway + body
}

// An open hidden before it was sent (a tab opened behind the one in front,
// or put behind another as it loaded) is held back by the browser: its times
// are how long it stood unseen, which nobody waited for, so they are counted
// but never judged against a budget. So is
// a milestone whose budget the visitor's network spent alone delivering the
// page it waits on: every byte after it waits as long, and nothing on the
// page runs before it arrives. Unless the server's own time alone spent it
// too: that wait is never the network's, as on an open just after a deploy
// whose gateway took 5.7 s of an 18 s open (T-3836).
let networkSpent = (
  wait: number | undefined,
  gateway: number | undefined,
  budget: number,
) => (wait ?? 0) > budget && (gateway ?? 0) <= budget

let slowOpen = (
  seen: Batch,
  { sink, commit, environment, opened, app }: Reporting,
): Bundle[] => {
  let open = seen.open
  if (!open || !opened || open.unseen) return []
  let offset = requestOffset(open)
  return openMilestones(open).flatMap(({ name, ms: elapsed, budget }) => {
    if (elapsed == null) return []
    // A page that never moved was laid out as it painted, which `paint`
    // already judged.
    if (name == 'settled' && !open.moved) return []
    if (networkSpent(networkWait(open, name), open.gateway, budget)) return []
    let ms = elapsed - offset
    if (ms <= budget) return []
    let kind = openName(opened.page, open, name)
    return capture({
      name: 'Slow interaction',
      message: `${kind} took ${Math.round(ms)} ms (budget ${budget} ms)`,
    }, {
      sink,
      commit,
      environment,
      eid: derivedEid(`open|${seen.id}|${name}`),
      at: new Date(seen.at).toISOString(),
      level: SLOW_LEVEL,
      fault: `interaction|${kind}`,
      during: { kind: 'browser interaction' },
      tags: {
        page: opened.page,
        ...app ? { app } : {},
        source: open.source,
        device: open.device,
        installed: open.installed,
        ms,
        ...offset ? { elapsed } : {},
        budget,
        ...open.server == null ? {} : { server: open.server },
        ...open.gateway == null ? {} : { gateway: open.gateway },
        estimated: open.estimated,
        ...open.headStart == null ? {} : { headStart: open.headStart },
        ...open.head == null ? {} : { head: open.head },
        ...open.from == null ? {} : { from: open.from },
        ...open.parsed == null ? {} : { parsed: open.parsed },
        ...open.frame == null ? {} : { frame: open.frame },
        ...open.unseen ? { unseen: true } : {},
        ...open.navigation,
        ...open.bytes == null ? {} : { bytes: open.bytes },
        ...open.ray ? { ray: open.ray } : {},
        ...open.controlled == null ? {} : { controlled: open.controlled },
        ...open.usable == null ? { usable: null } : {},
        ...open.stage == null ? {} : { stage: open.stage },
        ...open.stages ? { stages: stagesLine(open.stages) } : {},
        ...open.left ? { left: true } : {},
        ...open.hidden ? { hidden: true } : {},
        ...open.waited ? { waited: waitedLine(open.waited) } : {},
        ...open.busy ? { busy: busyLine(open.busy) } : {},
        ...open.moved ? { moved: open.moved } : {},
        ...open.moves ? { moves: movesLine(open.moves) } : {},
        account: 'person',
        entrypoint: 'browser interaction',
      },
    })
  })
}

let rows = (
  seen: Batch,
  reporting: Reporting,
): Bundle[] => [
  ...interactionRows(seen, reporting.commit, reporting.opened),
  ...slowOpen(seen, reporting),
  ...seen.points.flatMap((p, i) => {
    let { sink, commit, environment, app } = reporting
    let name = interactionName(p)
    let cause = reporting.names.unexpected(p.target)
    let budget = reporting.names.budgetOf(p.target)
    // A reload is counted, never a slow press: its time is the page
    // standing blank until the new one paints. One nobody chose is a bug.
    // A press that crossed to another page is judged as an open is: one whose
    // budget the visitor's network spent alone delivering the page is not
    // the site's, as on a London VM whose page the edge sent in 54 ms and
    // whose browser took 623 ms to receive (T-5579). The edge judges a
    // redirect on the way itself (workers/yak/front `slowRedirect`).
    let wait = p.gateway == null ? undefined : p.server - p.gateway
    // A press is done once its page holds still: one drawn in time whose
    // parts moved after is as slow as its last move (`settled`).
    let took = Math.max(p.ms, p.settled ?? 0)
    let late = p.ms <= budget && took > budget
    if (
      !cause &&
      (took <= budget || reporting.names.reloading(p.target) ||
        networkSpent(wait, p.gateway, budget))
    ) return []
    if (late) name = settledName(p)
    return capture({
      name: cause ? 'Unexpected reload' : 'Slow interaction',
      message: cause
        ? `${p.page} reloaded under the person (${cause}), blank ${
          Math.round(p.ms)
        } ms`
        : `${name} took ${Math.round(took)} ms${
          late ? `, drawn at ${Math.round(p.ms)} ms and moving after` : ''
        }${
          Object.hasOwn(reporting.names.ANSWERS, p.target)
            ? ` (budget ${budget} ms)`
            : ''
        }`,
    }, {
      sink,
      commit,
      environment,
      eid: derivedEid(`interaction|${seen.id}|${i}`),
      at: new Date(seen.at).toISOString(),
      level: cause ? 'error' : SLOW_LEVEL,
      fault: `interaction|${name}`,
      during: { kind: 'browser interaction' },
      tags: {
        page: p.page,
        target: p.target,
        ms: p.ms,
        input: p.input,
        server: p.server,
        script: p.script,
        render: p.render,
        ...p.ray ? { ray: p.ray } : {},
        ...p.form ? { form: p.form } : {},
        ...p.destination ? { destination: p.destination } : {},
        ...p.gateway == null ? {} : { gateway: p.gateway },
        ...p.settled == null ? {} : { settled: p.settled },
        ...p.moved ? { moved: p.moved } : {},
        ...p.moves ? { moves: movesLine(p.moves) } : {},
        ...p.navigation,
        ...app ? { app } : {},
        account: 'person',
        entrypoint: 'browser interaction',
      },
    })
  }),
]

/** Accept a bounded batch of value-free timings. Its immutable rows can be
 * redelivered without inflating the digest or a bug's occurrence count. */
export let reportInteractions = async (
  req: Request,
  reporting: Reporting,
): Promise<Response> => {
  let empty = () => new Response(null, { status: 204 })
  if (req.method != 'POST' || !req.body) return empty()
  let bytes = await holding({ stream: req.body }, MAX_BODY)
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    return empty()
  }
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return empty()
  }
  let got = batch(
    value,
    (reporting.now ?? Date.now)(),
    !!reporting.opened,
    reporting.names,
  )
  if (got) {
    try {
      await reporting.sink(rows(got, reporting))
    } catch (error) {
      reporting.failed(error)
    }
  }
  return empty()
}
