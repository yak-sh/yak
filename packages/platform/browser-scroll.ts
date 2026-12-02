/** Main-thread work recorded during a bounded scroll in a browser visit. */
export type Scroll = {
  distance: number
  tasks: number
  longest: number
  blocking: number
}

export let SCROLL_BUDGET = 100
export let SCROLL_READ = 2500

// Long Tasks count work of 50 ms or more. Charge only its overlap with the
// scroll after the first 50 ms, so work before or after the sample is excluded.
export let scrollTiming = (
  distance: number,
  start: number,
  end: number,
  tasks: readonly Pick<PerformanceEntry, 'startTime' | 'duration'>[],
): Scroll => {
  let seen = tasks.filter((task) =>
    task.startTime < end && task.startTime + task.duration > start
  )
  let overlap = (from: number, to: number) =>
    Math.max(0, Math.min(to, end) - Math.max(from, start))
  return {
    distance: Math.round(distance),
    tasks: seen.length,
    longest: Math.round(
      Math.max(
        0,
        ...seen.map((task) =>
          overlap(task.startTime, task.startTime + task.duration)
        ),
      ),
    ),
    blocking: Math.round(
      seen.reduce(
        (ms, task) =>
          ms + overlap(task.startTime + 50, task.startTime + task.duration),
        0,
      ),
    ),
  }
}

let measure = async (summarize: typeof scrollTiming) => {
  if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) return null
  let root = document.scrollingElement
  if (!root || document.hidden) return null
  let { scrollLeft: x, scrollTop: y } = root
  let distance = Math.min(
    root.scrollHeight - root.clientHeight - y,
    root.clientHeight * 4,
  )
  if (distance < 32) return null
  let set = (top: number) =>
    root.scrollTo({ left: x, top, behavior: 'instant' })
  let tasks: PerformanceEntry[] = []
  let watch = new PerformanceObserver((list) =>
    tasks.push(...list.getEntries())
  )
  watch.observe({ type: 'longtask' })
  let start = performance.now()
  try {
    await new Promise<void>((done) => {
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
}

/** Evaluated inside the browser's isolated world after the preview capture. */
export let SCROLL_SCRIPT = `(${measure})(${scrollTiming})`
