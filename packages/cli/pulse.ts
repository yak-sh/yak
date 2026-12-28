// What a process's loops say as they turn. A loop that must keep turning (the
// effects pool's worker) beats at each turn; one that has not beaten within
// its bound has stopped, though the thread under it may still run timers, and
// the watchdog (./watchdog.ts) stops pinging for it so systemd restarts the
// process. A loop is heard from its first beat, so a process that never runs
// one is never judged by it.

let loops = new Map<string, {
  at: number
  within: number
  detail?: () => string | undefined
}>()

/** A loop named `name` that should beat at least every `within` ms: answers
 * its beat. `detail` is only read when reporting a stall. */
export let pulse = (
  name: string,
  within: number,
  now: () => number = performance.now.bind(performance),
  detail?: () => string | undefined,
): () => void =>
() => void loops.set(name, { at: now(), within, detail })

/** The loops that have not beaten within their bound, by name. */
export let stalled = (
  now: number = performance.now(),
): string[] =>
  [...loops].flatMap(([name, { at, within }]) =>
    now - at > within ? [name] : []
  )

/** What the named loops are waiting on when the watchdog reports them. */
export let details = (names: string[]): string[] =>
  names.flatMap((name) => {
    try {
      let detail = loops.get(name)?.detail?.()
      return detail ? [`${name}: ${detail}`] : []
    } catch {
      return [`${name}: could not read stall diagnostics`]
    }
  })

/** Forget every loop, for tests. */
export let forget = (): void => loops.clear()
