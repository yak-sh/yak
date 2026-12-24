// Drive declared files through the executor. Loading and dependency observation
// belong to the caller; the executor owns assertions, timing and failures.
import { apart, end, file, type Outcome, type Print, print } from './run.ts'
import type { Test } from './suite.ts'
import { tick } from './wait.ts'

/** Load each file, then run its tests and end it (./run.ts `end`) before
 * loading the next, each file with its own global error events (./run.ts
 * `apart`). Says what loading took in all and each file's load, and what
 * each file took whole.
 * Once `full` says the runtime holds all it should, after a file, the files
 * not yet loaded are left in `rest` for another runtime.
 * Once `over` says time is out, no test starts, and the file it was on is left
 * in `rest` with those after it, untimed: some of its tests did not run.
 * What it reports goes to `output`, the runtime's stdout unless given. */
export let drive = async (
  paths: string[],
  load: (path: string) => Promise<Test[]>,
  {
    timeout = 50_000,
    verbose = false,
    full = (): boolean | Promise<boolean> => false,
    over = () => false,
    output = print,
  }: {
    timeout?: number
    verbose?: boolean
    full?: () => boolean | Promise<boolean>
    over?: () => boolean
    output?: Print
  } = {},
) => {
  let outcomes: Outcome[] = []
  let loading = 0
  let loads: Record<string, number> = {}
  let took: Record<string, number> = {}
  for (let [i, path] of paths.entries()) {
    if (over() || i && await full()) {
      return { outcomes, loading, loads, took, rest: paths.slice(i) }
    }
    output(`loading ${path}\n`)
    apart()
    let begun = performance.now()
    let tests = await load(path)
    let loaded = performance.now() - begun
    loading += loaded
    let ran = await file(path, tests, timeout, loaded, verbose, output, over)
    outcomes.push(...ran)
    outcomes.push(...await end(path, timeout, verbose, output))
    // What the file put off to a later task, such as giving back the window a
    // closed view was lent (@yaks/react/draw), is done before the next loads.
    await tick()
    if (ran.length < tests.length) {
      return { outcomes, loading, loads, took, rest: paths.slice(i) }
    }
    loads[path] = loaded
    took[path] = Math.round(performance.now() - begun)
  }
  return { outcomes, loading, loads, took, rest: [] as string[] }
}
