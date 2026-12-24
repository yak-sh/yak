/** Main-thread work recorded during a bounded scroll in a browser visit. */
export type Scroll = {
  distance: number
  tasks: number
  longest: number
  blocking: number
}

export let SCROLL_BUDGET = 100
/** How long one scroll sample may take. */
export let SCROLL_READ = 2500

/**
 * Sample a scroll, and once more when it is over budget, keeping the lesser.
 * A hosted browser shares its machine, so one long task in a sample can be
 * the machine's and not the page's; a page slow to scroll is slow twice.
 * A second sample that fails is reported, and the first stands.
 */
export let steady = async (
  sample: () => Promise<Scroll | null>,
  report: (error: unknown) => void,
): Promise<Scroll | null> => {
  let first = await sample()
  if (!first || first.blocking <= SCROLL_BUDGET) return first
  try {
    let again = await sample()
    return again && again.blocking < first.blocking ? again : first
  } catch (e) {
    report(e)
    return first
  }
}

/** Where a scroll was sampled: the app by name and eid, its live version, the
 * page's path and the viewport's width. */
export type Scrolled = {
  app: string
  eid: string
  version: number | null
  page: string
  viewport: number
}

/**
 * The slow interaction a scroll over {@link SCROLL_BUDGET} files, as the
 * error, tags and fault of a defect; none for a scroll within it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { slowScroll } from './scroll.ts'
 * let at = { app: 'a/b', eid: 'e', version: 1, page: '/b/', viewport: 390 }
 * let scroll = { distance: 500, tasks: 2, longest: 60, blocking: 100 }
 * equal(slowScroll(scroll, at), null)
 * ```
 */
export let slowScroll = (
  scroll: Scroll | undefined,
  at: Scrolled,
): {
  error: { name: string; message: string }
  tags: Record<string, string>
  fault: string
} | null => {
  if (!scroll || scroll.blocking <= SCROLL_BUDGET) return null
  let page = at.page.slice(0, 250)
  return {
    error: {
      name: 'Slow interaction',
      message: `Scrolling ${at.app}${page} blocked the main thread for ` +
        `${scroll.blocking} ms (budget ${SCROLL_BUDGET} ms)`,
    },
    tags: {
      app: at.app,
      version: String(at.version),
      page,
      viewport: String(at.viewport),
      distance: String(scroll.distance),
      tasks: String(scroll.tasks),
      longest: String(scroll.longest),
      blocking: String(scroll.blocking),
      budget: String(SCROLL_BUDGET),
    },
    fault: `interaction|scroll|${at.eid}|${page}`,
  }
}

/**
 * The script that sums the main-thread work of a scroll: a function of the
 * distance moved, the scroll's start and end, and the Long Tasks seen. Long
 * Tasks count work of 50 ms or more; only its overlap with the scroll after
 * the first 50 ms is charged, so work before or after the sample is excluded.
 *
 * The scripts here are written as the text they run, since a bundler's
 * helpers would not come along with a function's own text.
 */
export let SCROLL_TIMING = `((distance, start, end, tasks) => {
  let seen = tasks.filter((task) =>
    task.startTime < end && task.startTime + task.duration > start
  )
  let overlap = (from, to) =>
    Math.max(0, Math.min(to, end) - Math.max(from, start))
  return {
    distance: Math.round(distance),
    tasks: seen.length,
    longest: Math.round(Math.max(
      0,
      ...seen.map((task) =>
        overlap(task.startTime, task.startTime + task.duration)
      ),
    )),
    blocking: Math.round(seen.reduce(
      (ms, task) =>
        ms + overlap(task.startTime + 50, task.startTime + task.duration),
      0,
    )),
  }
})`

// Scroll the page down by up to four windows over 850 ms, watching Long
// Tasks, then put it back. Null when the page cannot scroll that far or the
// browser has no Long Tasks.
let MEASURE = `(async (summarize) => {
  if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) return null
  let root = document.scrollingElement
  if (!root || document.hidden) return null
  let { scrollLeft: x, scrollTop: y } = root
  let distance = Math.min(
    root.scrollHeight - root.clientHeight - y,
    root.clientHeight * 4,
  )
  if (distance < 32) return null
  let set = (top) => root.scrollTo({ left: x, top, behavior: 'instant' })
  let tasks = []
  let watch = new PerformanceObserver((list) => tasks.push(...list.getEntries()))
  watch.observe({ type: 'longtask' })
  let start = performance.now()
  try {
    await new Promise((done) => {
      let frame = () => {
        let at = Math.min(1, (performance.now() - start) / 850)
        set(y + at * distance)
        if (at < 1) requestAnimationFrame(frame)
        else requestAnimationFrame(() => done())
      }
      requestAnimationFrame(frame)
    })
    let end = performance.now()
    let moved = root.scrollTop - y
    // Let the observer receive the task that held the last scroll frame.
    await new Promise((done) => setTimeout(done, 50))
    return moved >= 32 && !document.hidden
      ? summarize(moved, start, end, [...tasks, ...watch.takeRecords()])
      : null
  } finally {
    watch.disconnect()
    set(y)
  }
})`

/** Evaluated inside the browser's isolated world after the preview capture. */
export let SCROLL_SCRIPT = `${MEASURE}(${SCROLL_TIMING})`
