// Per-command diagnostics shared by the CLI and the tools it runs.
import { AsyncLocalStorage } from 'node:async_hooks'

export type Measurements = Record<string, number>

let current = new AsyncLocalStorage<Measurements>()

/** Collect diagnostic durations and counts for one command. */
export let measuring = <T>(measurements: Measurements, run: () => T): T =>
  current.run(measurements, run)

/** Record a code-named duration or count, never a tool argument. */
export let measure = (name: string, value: number): void => {
  let measurements = current.getStore()
  if (
    measurements && /^[a-z][a-z0-9_]*$/.test(name) &&
    Number.isFinite(value) && value >= 0
  ) measurements[name] = value
}

/** Measure a phase even when it throws, without changing its result. */
export let measured = async <T>(
  name: string,
  run: () => Promise<T>,
  now: () => number = () => performance.now(),
): Promise<T> => {
  if (!measuringCommand()) return run()
  let started = now()
  try {
    return await run()
  } finally {
    measure(name, now() - started)
  }
}

/** Also used to opt a warm command into measurements on its server. */
export let MEASUREMENTS = 'x-yak-measurements'

export let measuringCommand = (): boolean => current.getStore() !== undefined
