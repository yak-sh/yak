// Compiler wall-clock phases, measured in its native runtime rather than the
// host Worker's I/O-only clock. Callbacks carry only fixed names and numbers,
// never source text, package names or credentials.
export type Phase =
  | 'install'
  | 'registry'
  | 'shelf'
  | 'worker'
  | 'carried'
  | 'used'
  | 'groups'
  | 'cache'
  | 'pages'
  | 'total'
export type Timing = Record<Phase, number> & {
  /** Shared-group cache lookups, counted rather than milliseconds. */
  hits: number
  misses: number
}
export type Report = (phase: Phase | 'hits' | 'misses', value: number) => void

/** Start a phase only when someone is listening; finish it even on failure. */
export let phase = (report: Report | undefined, name: Phase) => {
  let at = report ? performance.now() : 0
  let finished = false
  return () => {
    if (report && !finished) report(name, performance.now() - at)
    finished = true
  }
}

/** Wall time spent in overlapping work, counted once: `report` hears each
 * stretch from the first start to the last finish. */
export let spans = (report?: (ms: number) => void) => {
  let open = 0, began = 0
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (report && !open++) began = performance.now()
    try {
      return await work()
    } finally {
      if (report && !--open) report(performance.now() - began)
    }
  }
}

/** Fixed metric names keep compiler diagnostics distinct from host stages. */
export let header = (timing: Record<string, number>) =>
  Object.entries(timing).filter(([name]) => name != 'hits' && name != 'misses')
    .map(([name, ms]) => `compiler_${name};dur=${ms.toFixed(3)}`).join(', ')

/** Add compiler relay timings while streaming the original answer through. */
export let timed = (
  response: Response,
  timing: Record<string, number>,
): Response => {
  let headers = new Headers(response.headers)
  headers.append('server-timing', header(timing))
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
