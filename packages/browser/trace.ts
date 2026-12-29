// What a page's main thread did while a visit's steps ran, from Chrome's
// trace (CDP `Tracing`): each task that held it over `LONG` ms, with its time
// split by what it spent it on. A long frame says how long style and layout
// took and which scripts held it; a trace says the rest: the frame callbacks
// and observers too small for a frame's script list, paint, and the garbage
// collector, and why its style and layout were redone: Chrome's
// invalidation tracking says, for each, what changed on which element.

import { type Clock, sleep, system } from '@yaks/fp'
import type { Session } from './visit.ts'

/** A task worth a line: one that held the main thread this long, in ms. */
export let LONG = 30

/** The categories a visit's trace records: the timeline DevTools draws, and
 * the page's own marks to place it. */
export let CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.invalidationTracking',
  'blink.user_timing',
  'toplevel',
  'v8.execute',
  'disabled-by-default-v8.cpu_profiler',
]

/** One event of a trace, as Chrome writes it: times in microseconds. */
export type TraceEvent = {
  name: string
  ph: string
  ts: number
  dur?: number
  pid: number
  tid: number
  id?: string
  args?: {
    name?: string
    data?: {
      url?: string
      startTime?: number
      cpuProfile?: { nodes?: ProfileNode[]; samples?: number[] }
      timeDeltas?: number[]
      /** an invalidation's element, as `DIV id='app' class='Talk_App'` */
      nodeName?: string
      reason?: string
      subtree?: boolean
      changedClass?: string
      changedId?: string
      changedAttribute?: string
      changedPseudo?: string
    }
    elementCount?: number
    beginData?: { dirtyObjects?: number; elementCount?: number }
  }
}

/** A function in V8's sampled profile, as a `ProfileChunk` names it. V8
 * leaves out what it does not know: the `url` of a function no script file
 * holds, such as a builtin or an evaluated string, and its `lineNumber`. */
export type ProfileNode = {
  id: number
  parent?: number
  callFrame?: { functionName?: string; url?: string; lineNumber?: number }
}

/** One long task: when it started (ms on the page's clock), how long it
 * took, its time by what it was spent on, the most first, how much its
 * style and layout redid (the elements styled and the objects laid out),
 * why (`why`, each kind of invalidation and how many times it came, the
 * most first), the functions V8's sampler most often found running in it
 * (`hot`), each as `name@file:line` and its ms, and the calls most of it
 * ran under (`under`), outermost first. */
export type Task = {
  at: number
  ms: number
  spent: [string, number][]
  styled: number
  laid: number
  why: [string, number][]
  hot: [string, number][]
  under: string[]
}

/** How many functions a long task names from the sampled profile. */
export let HOT = 5

/** How many kinds of invalidation a long task names. */
export let WHY = 6

// An invalidation, in the words a line uses: what changed and on which
// element, for a change scheduled; why a style was recalculated, and on
// which element where it was its whole subtree; why an object was laid out
// again, and which. An element is named by its tag, id and classes, cut
// short.
let node = (name = '') => name.length > 64 ? name.slice(0, 63) + '…' : name
let invalidation = ({ name, args }: TraceEvent): string | undefined => {
  let d = args?.data
  if (!d) return
  if (name == 'ScheduleStyleInvalidationTracking') {
    let changed = d.changedClass != null
      ? `class ${d.changedClass}`
      : d.changedId != null
      ? `id ${d.changedId}`
      : d.changedAttribute != null
      ? `attribute ${d.changedAttribute}`
      : d.changedPseudo != null
      ? `pseudo ${d.changedPseudo}`
      : 'something'
    return `changed ${changed} on ${node(d.nodeName)}`
  }
  if (name == 'StyleRecalcInvalidationTracking') {
    return `restyled ${d.reason ?? ''}${
      d.subtree ? ` subtree ${node(d.nodeName)}` : ''
    }`
  }
  if (name == 'StyleInvalidatorInvalidationTracking') {
    return `invalidated ${d.reason ?? ''}`
  }
  if (name == 'LayoutInvalidationTracking') {
    return `relaid ${d.reason ?? ''} ${node(d.nodeName)}`
  }
}

// The samples V8's profiler took on the page's process: each a time, in the
// trace's microseconds, the function running then, and how long it stood
// until the next. A profile is a `Profile` event and the `ProfileChunk`s that
// share its id, each adding nodes and samples spaced by their time deltas.
type Sample = {
  ts: number
  us: number
  node: ProfileNode
  stack: ProfileNode[]
}
let IDLE = new Set(['(root)', '(program)', '(idle)', '(garbage collector)'])
let sampled = (events: TraceEvent[], pid: number): Sample[] => {
  let out: Sample[] = []
  for (let start of events) {
    if (start.name != 'Profile' || start.pid != pid) continue
    let nodes = new Map<number, ProfileNode>()
    let ts = start.args?.data?.startTime ?? start.ts
    let times: [number, number][] = []
    for (let chunk of events) {
      if (
        chunk.name != 'ProfileChunk' || chunk.pid != pid || chunk.id != start.id
      ) continue
      let data = chunk.args?.data
      for (let node of data?.cpuProfile?.nodes ?? []) nodes.set(node.id, node)
      let deltas = data?.timeDeltas ?? []
      for (let [i, id] of (data?.cpuProfile?.samples ?? []).entries()) {
        ts += deltas[i] ?? 0
        times.push([ts, id])
      }
    }
    // Each sample's calls, outermost first, read once per function.
    let stacks = new Map<number, ProfileNode[]>()
    let stackOf = (node: ProfileNode): ProfileNode[] => {
      let held = stacks.get(node.id)
      if (held) return held
      stacks.set(node.id, [node]) // a parent loop ends here
      let up = node.parent == null ? undefined : nodes.get(node.parent)
      let stack = [...up ? stackOf(up) : [], node]
      stacks.set(node.id, stack)
      return stack
    }
    for (let [i, [at, id]] of times.entries()) {
      let node = nodes.get(id)
      // The last stands as long as the one before it did.
      let next = times[i + 1]?.[0] ?? 2 * at - (times[i - 1]?.[0] ?? at)
      if (node) out.push({ ts: at, us: next - at, node, stack: stackOf(node) })
    }
  }
  return out.sort((a, b) => a.ts - b.ts)
}
let named = ({ callFrame: f = {} }: ProfileNode) => {
  let name = f.functionName || '(anonymous)'
  if (!f.url) return name
  let line = f.lineNumber == null ? '' : `:${f.lineNumber + 1}`
  return `${name}@${file(f.url)}${line}`
}

// Script runs under these: their own time is the script's, named by the
// file of the nearest one that says it.
let SCRIPT = new Set([
  'FunctionCall',
  'EvaluateScript',
  'v8.compile',
  'v8.compileModule',
  'v8.evaluateModule',
  'v8.callFunction',
  'v8.run',
  'TimerFire',
  'FireAnimationFrame',
  'FireIdleCallback',
  'EventDispatch',
  'RunMicrotasks',
  'V8.Execute',
  'XHRReadyStateChange',
])

// What a timeline event is, in the words a line uses.
let WORDS: Record<string, string> = {
  UpdateLayoutTree: 'style',
  RecalculateStyles: 'style',
  Layout: 'layout',
  PrePaint: 'prepaint',
  Paint: 'paint',
  PaintImage: 'paint',
  Layerize: 'layerize',
  UpdateLayer: 'layerize',
  Commit: 'commit',
  HitTest: 'hit-test',
  ParseHTML: 'parse',
  ParseAuthorStyleSheet: 'parse-css',
  MajorGC: 'gc',
  MinorGC: 'gc',
  'V8.GC_SCAVENGER': 'gc',
  'Decode Image': 'decode',
  'ResizeObserver::BroadcastObservations': 'resize-observer',
  'IntersectionObserverController::computeIntersections': 'intersections',
  ScheduleStyleRecalculation: 'style',
}

let file = (url: string) => url.split('/').pop()!.split('?')[0] || url

// The items of `sorted`, by time, that start from `from` up to `end`. A long
// visit's trace holds many long tasks among far more events, and reading all
// of them for each task held the thread too long for the visit's beat.
let within = <T extends { ts: number }>(
  sorted: T[],
  from: number,
  end: number,
): T[] => {
  let first = (ts: number) => {
    let low = 0
    let high = sorted.length
    while (low < high) {
      let mid = (low + high) >> 1
      if (sorted[mid].ts < ts) low = mid + 1
      else high = mid
    }
    return low
  }
  return sorted.slice(first(from), first(end))
}

/** The long tasks on the page's main thread in `events`, each placed on the
 * page's clock by the mark `zero` names: `ms` is where that mark stood. */
export let tasks = (
  events: TraceEvent[],
  zero: { name: string; ms: number },
): Task[] => {
  // The page's thread is the one its mark is on; a trace holds every
  // renderer's.
  let mark = events.find((e) => e.name == zero.name)
  let main = mark ??
    events.find((e) =>
      e.ph == 'M' && e.name == 'thread_name' && e.args?.name == 'CrRendererMain'
    )
  if (!main) return []
  let on = (e: TraceEvent) => e.pid == main.pid && e.tid == main.tid
  let complete = events
    .filter((e) => on(e) && e.ph == 'X' && e.dur != null)
    .sort((a, b) => a.ts - b.ts || b.dur! - a.dur!)
  let at = (ts: number) =>
    Math.round(((ts - (mark?.ts ?? ts)) / 1000 + zero.ms) * 10) / 10
  let ms = (us: number) => Math.round(us / 100) / 10
  let samples = sampled(events, main.pid)
  let invalidations = events.flatMap((e) => {
    let said = on(e) ? invalidation(e) : undefined
    return said ? [{ ts: e.ts, said }] : []
  }).sort((a, b) => a.ts - b.ts)
  let why = (from: number, end: number) => {
    let by = new Map<string, number>()
    for (let { said } of within(invalidations, from, end)) {
      by.set(said, (by.get(said) ?? 0) + 1)
    }
    return [...by].sort((a, b) => b[1] - a[1]).slice(0, WHY)
  }
  let hot = (from: number, end: number) => {
    let by = new Map<string, number>()
    for (let s of within(samples, from, end)) {
      if (IDLE.has(s.node.callFrame?.functionName ?? '')) continue
      let name = named(s.node)
      by.set(name, (by.get(name) ?? 0) + Math.min(s.us, end - s.ts))
    }
    return [...by]
      .map(([name, us]) => [name, ms(us)] as [string, number])
      .filter(([, n]) => n >= 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, HOT)
  }
  // From the outermost call, the one that held most of the task's sampled
  // time, and within it the next, while one call still held half of it.
  let under = (from: number, end: number) => {
    let inside = within(samples, from, end).filter((s) =>
      !IDLE.has(s.node.callFrame?.functionName ?? '')
    )
    let whole = inside.reduce((n, s) => n + s.us, 0)
    let path: string[] = []
    for (let depth = 0;; depth++) {
      let by = new Map<ProfileNode, number>()
      for (let s of inside) {
        let node = s.stack[depth]
        if (node) by.set(node, (by.get(node) ?? 0) + s.us)
      }
      let [top, us] = [...by].sort((a, b) => b[1] - a[1])[0] ?? []
      if (!top || us! * 2 < whole) return path
      inside = inside.filter((s) => s.stack[depth] == top)
      if (!IDLE.has(top.callFrame?.functionName ?? '')) path.push(named(top))
    }
  }
  let out: Task[] = []
  for (let task of complete) {
    if (task.name != 'RunTask' || task.dur! < LONG * 1000) continue
    let end = task.ts + task.dur!
    // An event of no length may stand at the task's very end.
    let inside = within(complete, task.ts, end + 1).filter((e) =>
      e != task && e.ts + e.dur! <= end
    )
    // Each event's own time: its length less its children's, walked as a
    // stack, so a parent's time is never counted twice.
    let spent = new Map<string, number>()
    let add = (label: string, us: number) =>
      spent.set(label, (spent.get(label) ?? 0) + us)
    let stack: { e: TraceEvent; label: string; own: number }[] = [
      { e: task, label: 'task', own: task.dur! },
    ]
    let close = (until: number) => {
      while (stack.length > 1) {
        let top = stack.at(-1)!
        if (top.e.ts + top.e.dur! > until) break
        stack.pop()
        add(top.label, top.own)
      }
    }
    for (let e of inside) {
      close(e.ts)
      let parent = stack.at(-1)!
      parent.own -= e.dur!
      let url = e.args?.data?.url
      let label = SCRIPT.has(e.name)
        ? url
          ? `js ${file(url)}`
          : parent.label.startsWith('js ')
          ? parent.label
          : 'js'
        : WORDS[e.name] ??
          (parent.label.startsWith('js ') ? parent.label : e.name)
      stack.push({ e, label, own: e.dur! })
    }
    close(Infinity)
    add('task', stack[0].own)
    let count = (name: string, n: (e: TraceEvent) => number | undefined) =>
      inside.filter((e) => e.name == name)
        .reduce((sum, e) => sum + (n(e) ?? 0), 0)
    out.push({
      at: at(task.ts),
      ms: ms(task.dur!),
      spent: [...spent]
        .map(([label, us]) => [label, ms(us)] as [string, number])
        .filter(([, n]) => n >= 1)
        .sort((a, b) => b[1] - a[1]),
      styled: count(
        'UpdateLayoutTree',
        (e) => e.args?.elementCount ?? e.args?.beginData?.elementCount,
      ),
      laid: count('Layout', (e) => e.args?.beginData?.dirtyObjects),
      why: why(task.ts, end),
      hot: hot(task.ts, end),
      under: under(task.ts, end),
    })
  }
  return out
}

// The events `tasks` reads whatever their phase.
let READ = new Set([
  'thread_name',
  'Profile',
  'ProfileChunk',
  'ScheduleStyleInvalidationTracking',
  'StyleRecalcInvalidationTracking',
  'StyleInvalidatorInvalidationTracking',
  'LayoutInvalidationTracking',
])

// What `tasks` reads of an event, or nothing of one it never reads. A long
// visit's trace is hundreds of thousands of events, too much to hold whole in
// a Worker's memory.
let kept = (e: TraceEvent, mark: string): TraceEvent | undefined => {
  let { name, ph, ts, dur, pid, tid, id, args } = e
  if (name != mark && !READ.has(name) && (ph != 'X' || dur == null)) return
  let out: TraceEvent = { name, ph, ts, dur, pid, tid, id }
  if (READ.has(name)) {
    let { stackTrace: _, ...data } = (args?.data ?? {}) as Record<
      string,
      unknown
    >
    out.args = { name: args?.name, data }
  } else if (args?.data?.url || args?.elementCount != null || args?.beginData) {
    let { data, elementCount, beginData } = args
    out.args = {
      data: data?.url ? { url: data.url } : undefined,
      elementCount,
      beginData: beginData && {
        dirtyObjects: beginData.dirtyObjects,
        elementCount: beginData.elementCount,
      },
    }
  }
  return out
}

/** What a trace held: how many events, whether the page's mark was among
 * them to find its thread by, and its long tasks. */
export type Traced = { events: number; marked: boolean; tasks: Task[] }

export type TraceRead = (
  phase: 'collecting' | 'collected' | 'summarized',
  data: {
    ms: number
    events: number
    retained: number
  },
) => void

/** Start tracing the page `cdp` drives; the answer stops it and says what
 * it held. */
export let tracing = async (
  cdp: Session,
  time: Clock = system,
  observe?: TraceRead,
): Promise<() => Promise<Traced>> => {
  let events: TraceEvent[] = []
  let count = 0
  cdp.on('Tracing.dataCollected', ({ value }: { value: TraceEvent[] }) => {
    count += value.length
    for (let e of value) {
      let read = kept(e, 'yak-trace')
      if (read) events.push(read)
    }
  })
  await cdp.send('Tracing.start', {
    categories: CATEGORIES.join(','),
    transferMode: 'ReportEvents',
  })
  let { result } = await cdp.send('Runtime.evaluate', {
    expression: "performance.mark('yak-trace').startTime",
    returnByValue: true,
  })
  return async () => {
    let done = new Promise((resolve) =>
      cdp.on('Tracing.tracingComplete', resolve)
    )
    let start = time.now()
    let heard = (phase: Parameters<TraceRead>[0], at: number) =>
      observe?.(phase, {
        ms: time.now() - at,
        events: count,
        retained: events.length,
      })
    heard('collecting', start)
    await cdp.send('Tracing.end')
    await done
    heard('collected', start)
    let collected = time.now()
    let trace = {
      events: count,
      marked: events.some((e) => e.name == 'yak-trace'),
      tasks: tasks(events, {
        name: 'yak-trace',
        ms: Number(result.value) || 0,
      }),
    }
    if (observe) {
      // A Worker's clock only advances across I/O. Let the timer fire
      // before reading it, so synchronous summarization isn't logged as 0.
      await sleep(0, undefined, time)
      heard('summarized', collected)
    }
    return trace
  }
}
