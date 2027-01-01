// Browser measurements use the same additive timing rows as server spans.
// Exact threshold counts sit beside the logarithmic histogram.
import type { Bundle } from '@yaks/graph'
import { minute, type TimingRow } from './model.ts'
import { type Measure, summarize } from './summary.ts'

export let INTERACTION = 'interaction' as const
export let OPEN = 'open' as const
export let FRAME = 16
export let SLOW = 100
export let MAX_POINTS = 24
export let MAX_MS = 60_000
export let INTERACTION_PATH = '/api/interaction'

export type Point = {
  page: string
  target: string
  ms: number
  input: number
  server: number
  script: number
  render: number
  ray?: string
  // Fixed caller-supplied labels for a form and the page it opened.
  form?: string
  destination?: string
  navigation?: Navigation
  // For a press that crossed to another page, the server's own time on it
  // (`serverOwn`), within `server`.
  gateway?: number
  // For a press that went to a page or a pane: from the press to the page's
  // final layout (`ms` or later), and how many of its parts moved after the
  // frame that first drew it, and the first few (`at` from its page's start).
  settled?: number
  moved?: number
  moves?: Move[]
}
/** A part of a page that moved after its first paint: when (from the
 * navigation's start), its path's last two steps of tag and first class,
 * and by how many pixels. */
export type Move = { at: number; what: string; by: number }
export let OPEN_PATH: string = INTERACTION_PATH + '?open=1'
export let OPEN_SOURCES = [
  'cold',
  'picture',
  'shell',
  'push',
  'prerender',
] as const
export let DEVICES = ['iphone-compact', 'phone', 'tablet', 'desktop'] as const
export let NAVIGATION_DETAILS = [
  // The page left, unloading (0 when it was another site's or there was none).
  'unloadEventStart',
  'unloadEventEnd',
  'workerStart',
  // Static routing: when the browser began matching the worker's routes (0
  // with none), and when a matched route began reading the cache.
  'workerRouterEvaluationStart',
  'workerCacheLookupStart',
  'fetchStart',
  'requestStart',
  'responseStart',
  'redirectCount',
  'redirectStart',
  'redirectEnd',
  'domainLookupStart',
  'domainLookupEnd',
  'connectStart',
  'secureConnectionStart',
  'connectEnd',
  'responseEnd',
  'domInteractive',
  'domContentLoadedEventStart',
  'domContentLoadedEventEnd',
  'loadEventStart',
] as const

// Each a browser gives: WebKit leaves some out.
export type Navigation = Partial<
  Record<typeof NAVIGATION_DETAILS[number], number>
>
/** A file a page loaded before it was usable: its name, when it was asked
 * for, when its service worker took it (0 for none), when its last byte came,
 * and the bytes sent. */
export type Waited = {
  name: string
  start: number
  worker: number
  end: number
  bytes: number
}

/** The main thread's long animation frames before a page was usable: how
 * many, their whole time and the part past 50 ms each that held input, and
 * the longest scripts in them: the file, how it was invoked
 * (PerformanceScriptTiming.invokerType) and its time. */
export type Busy = {
  frames: number
  total: number
  blocking: number
  scripts: { name: string; invoker: string; ms: number }[]
}

export type Open = {
  source: typeof OPEN_SOURCES[number]
  picture: boolean
  device: typeof DEVICES[number]
  installed: boolean
  paint: number | null
  usable: number | null
  // When the page reached its final layout: its first paint, or the last
  // time a part of it moved after that. Its load is this time.
  settled?: number | null
  // How many parts moved after the first paint, and the first few.
  moved?: number
  moves?: Move[]
  server: number | null
  estimated: boolean
  // The page has a service worker controller.
  controlled?: boolean
  // Offsets in the browser from the navigation start (Batch.at).
  navigation?: Navigation
  // The first document's size once decoded: a picture is as large as the
  // page it kept, and parsing it is the open's own work.
  bytes?: number
  // How far a picture's bootstrap came (@yaks/web/picture), and whether the
  // open was sent as the page was left before it was usable, and hidden.
  stage?: string
  // When the bootstrap reached each stage, by its name.
  stages?: Record<string, number>
  left?: boolean
  hidden?: boolean
  // When the first document's earliest head script and then its open
  // observer ran, before the document finished parsing and drew a frame.
  headStart?: number
  head?: number
  // The kind of this site's page the person left for it (`pageKind`).
  from?: string
  parsed?: number
  frame?: number
  unseen?: boolean
  // The server's own time on the page (Server-Timing `gateway`, or `front`
  // when the front Worker held it longer), within `server`.
  gateway?: number
  ray?: string
  // The last files in before usable, keeping a stylesheet slot when present.
  waited?: Waited[]
  // What held the main thread before the page was usable.
  busy?: Busy
}
export type Batch = { id: string; at: number; points: Point[]; open?: Open }

/** The server's own time on a page, as its Server-Timing says it: the
 * gateway's, or the front's when the front answered or passed it on. None
 * when it said neither. */
/// serverOwn([{ name: 'gateway', duration: 40 }, { name: 'front', duration: 54 }]) -> 54
/// serverOwn([{ name: 'yak-ray', duration: 0 }]) -> undefined
export let serverOwn = (
  timing: readonly { name: string; duration: number }[] | undefined,
): number | undefined => {
  let own = (timing ?? []).filter((t) =>
    t.name == 'gateway' || t.name == 'front'
  )
  return own.length ? Math.max(...own.map((t) => t.duration)) : undefined
}
export type Phases = Pick<Point, 'input' | 'server' | 'script' | 'render'>

/** Split one elapsed interval, accounting for each millisecond once. The
 * input delay and server wait are measured, and render is the remaining
 * time between committing the result and its frame. */
export let phases = (
  ms: number,
  input: number,
  server: number,
  render: number,
): Phases => {
  input = Math.min(ms, Math.max(0, input))
  server = Math.min(ms - input, Math.max(0, server))
  render = Math.min(ms - input - server, Math.max(0, render))
  return { input, server, render, script: ms - input - server - render }
}

export let interactionName = (
  { page, target }: Pick<Point, 'page' | 'target'>,
): string => `${page} → ${target}`

/** The name a press's time to its final layout is counted under. */
export let settledName = (p: Pick<Point, 'page' | 'target'>): string =>
  `${interactionName(p)} settled`

// T-3503's fast-4G runs: 152–512 ms to the picture and 945–1441 ms
// to a fresh reopen, with cold paint and usable usually within 2.1 and 3.3 s.
// T-3578's live shell painted in 60–140 ms: a page drawn from the phone
// paints within a few hundred. A shell is usable when a cold page is.
// The existing under100 count tracks the picture's paint goal.
export let openMilestones = (
  open: Open,
): { name: string; ms: number | null; budget: number }[] => {
  let paint = open.picture ? 400 : 2200
  let usable = open.picture && open.source != 'shell' ? 1500 : 3500
  return [
    { name: 'paint', ms: open.paint, budget: paint },
    { name: 'usable', ms: open.usable, budget: usable },
    // A page is loaded once it is laid out as it stays: a part that moves
    // after the first paint makes the load as long as that.
    ...open.settled === undefined
      ? []
      : [{ name: 'settled', ms: open.settled, budget: usable }],
  ]
}

export let openName = (page: string, open: Open, milestone: string): string =>
  interactionName({
    page,
    target: `open ${open.source}${
      open.source == 'push' && open.picture ? ' picture' : ''
    } ${open.device} ${milestone}`,
  })

export let interactionRows = (
  { id, at, points, open }: Batch,
  commit?: string,
  opened?: { page: string; person?: string | null },
): TimingRow[] => {
  let events = points.flatMap((p): Measure[] => [
    {
      kind: INTERACTION,
      name: interactionName(p),
      stage: 'end',
      time: 0,
      duration: p.ms,
      counts: {
        under16: Number(p.ms < FRAME),
        under100: Number(p.ms < SLOW),
        input: p.input,
        server: p.server,
        script: p.script,
        render: p.render,
      },
    },
    ...p.settled == null ? [] : [{
      kind: INTERACTION,
      name: settledName(p),
      stage: 'end' as const,
      time: 0,
      duration: p.settled,
      counts: {
        under100: Number(p.settled < SLOW),
        moved: p.moved ?? 0,
        // a page that moved after it was first drawn
        shifted: Number(!!p.moved),
      },
    }],
  ])
  if (open && opened && open.unseen) {
    // Nobody was looking, so its times are no measure of the page: it is
    // counted once, apart from every milestone.
    events.push({
      kind: OPEN,
      name: openName(opened.page, open, 'unseen'),
      stage: 'end',
      time: 0,
      duration: 0,
      counts: { installed: Number(open.installed) },
    })
  } else if (open && opened) {
    for (let { name, ms, budget } of openMilestones(open)) {
      events.push({
        kind: OPEN,
        name: openName(opened.page, open, ms == null ? `no ${name}` : name),
        stage: 'end',
        time: 0,
        duration: ms ?? 0,
        counts: {
          under16: Number(ms != null && ms < FRAME),
          under100: Number(ms != null && ms < SLOW),
          overBudget: Number(ms != null && ms > budget),
          installed: Number(open.installed),
          ...open.controlled == null
            ? {}
            : { controlled: Number(open.controlled) },
          ...name == 'settled'
            ? { moved: open.moved ?? 0, shifted: Number(!!open.moved) }
            : {},
          ...name == 'paint'
            ? {
              estimated: Number(open.estimated && ms != null),
              ...open.server == null ? {} : { server: open.server },
            }
            : {},
          ...ms == null
            ? { left: Number(!!open.left), hidden: Number(!!open.hidden) }
            : {},
        },
      })
    }
  }
  let rows = summarize(events, {
    process: id,
    origin: at,
    before: minute(at) + 60_000,
    commit,
  })
  let person = opened?.person
  return open && person
    ? rows.map((row) => ({
      ...row,
      during: { ...row.during, entity: person },
    }))
    : rows
}

export type InteractionKind = {
  name: string
  n: number
  max: number
  total: number
}
export type InteractionSummary = {
  n: number
  under16: number
  under100: number
  kinds: InteractionKind[]
  // Page loads and presses to a page or pane timed to their final layout:
  // how many, how many held still after their first paint, and their whole
  // time to it.
  layout: { n: number; still: number; total: number }
}

// A row timing a load or press to its final layout (`settledName`, an open's
// `settled` milestone), and not one left before it painted.
let settles = (name: string) =>
  name.endsWith(' settled') && !name.endsWith(' no settled')

/** Merge all interaction batches in a window and rank kinds by their peak.
 * The times to final layout, of presses and of opens, are summed apart. */
export let interactionSummary = (rows: Bundle[]): InteractionSummary => {
  let kinds = new Map<string, InteractionKind>()
  let total = { n: 0, under16: 0, under100: 0 }
  let layout = { n: 0, still: 0, total: 0 }
  for (let row of rows) {
    let t = row.timing as Partial<TimingRow['timing']> | undefined
    if (!t?.name || !t.n) continue
    if ((t.op == INTERACTION || t.op == OPEN) && settles(t.name)) {
      layout.n += t.n
      layout.still += t.n - (t.counts?.shifted ?? 0)
      layout.total += t.total ?? 0
      continue
    }
    if (t.op != INTERACTION) continue
    let held = kinds.get(t.name) ?? { name: t.name, n: 0, max: 0, total: 0 }
    held.n += t.n
    held.max = Math.max(held.max, t.max ?? 0)
    held.total += t.total ?? 0
    kinds.set(t.name, held)
    total.n += t.n
    total.under16 += t.counts?.under16 ?? 0
    total.under100 += t.counts?.under100 ?? 0
  }
  return {
    ...total,
    layout,
    kinds: [...kinds.values()].sort((a, b) =>
      b.max - a.max || b.total / b.n - a.total / a.n ||
      a.name.localeCompare(b.name)
    ),
  }
}
