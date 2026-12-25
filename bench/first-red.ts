/** Finds the commit that first turned a failing test or check red, by running
 * it at the commits between one it passes on and one it fails on. The search
 * is over data; `at` is its one door, and runs on the clone's machine
 * (bin/elsewhere.ts), so nothing is checked out or run on the box. */

import { elsewhere } from '../bin/elsewhere.ts'
import { CHECKED } from '../bin/check-work.ts'
import { sleep } from '@yaks/fp'

/** A test or check that failed, the file it lives in, when known, the files
 * that file imports, when read, and the error the runner printed for it. */
export type Failed = {
  name: string
  file?: string
  imports?: string[]
  error?: string
}

/// red('a test => ./w/a_test.ts:4:1') -> { name: 'a test', file: 'w/a_test.ts' }
/// red('ok | 3 passed') -> undefined
/** The failed test a line of the runner's errors names. */
export let red = (line: string): Failed | undefined => {
  let [, name, file] = line.match(/^(.+) => \.\/(\S+?)(?::\d+:\d+)?$/) ?? []
  return name ? { name, file } : undefined
}

/// same('w/a.ts:30 edcff31fd8b8') -> 'w/a.ts edcff31fd8b8'
/// same('a test') -> 'a test'
/** A failure's name at any commit: an example's names the line it is on, which
 * an edit above it moves, beside the digest of its code. */
export let same = (name: string) => name.replace(/:\d+ (?=[0-9a-f]{12}$)/, ' ')

/** Which of `them` fail at a commit; none when it cannot be told. */
export type Probe = (
  sha: string,
  them: Failed[],
) => Promise<Failed[] | undefined>

/// let line = ['a', 'b', 'c', 'd', 'e'], broke = { t: 'b', u: 'd' }
/// let probe = (sha, them) => Promise.resolve(them.filter((f) => sha >= broke[f.name]))
/// [...await firstRed(line, 'c', [{ name: 't' }, { name: 'u' }], probe)] -> [['u', 'd'], ['t', 'b']]
/// [...await firstRed(line, 'a', [{ name: 'u' }], () => Promise.resolve([]))] -> []
/// [...await firstRed(line, 'a', [{ name: 'u' }], () => Promise.resolve(undefined))] -> []
/** The commit each of `failed` first fails at, by name. `line` is main's
 * commits oldest first: the last green one, then each up to the red run's.
 * `before` is the commit of the run before, where a failure new to this run
 * passes, unless a check that failed first hid it; then the search goes back
 * to the green. A failure is left out when it passes at the red run's own
 * commit (a flake, or a test another file broke), fails at the green (its
 * cause is no commit: a date that passed), or cannot be run. */
export let firstRed = async (
  line: string[],
  before: string | undefined,
  failed: Failed[],
  probe: Probe,
): Promise<Map<string, string>> => {
  let found = new Map<string, string>()
  // `span` runs from a commit where all of `them` pass to one where all fail.
  let search = async (span: string[], them: Failed[]): Promise<void> => {
    if (!them.length) return
    if (span.length == 2) {
      for (let f of them) found.set(f.name, span[1])
      return
    }
    let mid = span.length >> 1
    let reds = await probe(span[mid], them)
    if (!reds) return
    await search(span.slice(0, mid + 1), reds)
    await search(span.slice(mid), them.filter((f) => !reds.includes(f)))
  }
  if (line.length < 2 || !failed.length) return found
  let left = await probe(line.at(-1)!, failed) ?? []
  let end = line.length
  for (let from of new Set([Math.max(0, line.indexOf(before ?? '')), 0])) {
    if (!left.length) break
    let reds = await probe(line[from], left)
    if (!reds) break
    await search(
      line.slice(from, end),
      left.filter((f) => !reds.includes(f)),
    )
    left = reds
    end = from + 1
  }
  return found
}

/** Runs a command at a commit: its exit code and output, or none when it could
 * not run. */
export type Run = (
  sha: string,
  argv: string[],
) => Promise<{ code: number; out: string } | undefined>

/** Whether a failure can be run by itself: a test by its file, a check by its
 * task. A step of a workflow cannot. */
export let runnable = (f: Failed) => !!f.file || f.name.startsWith('check:')

/** A probe that runs the failing tests' files together and each check alone.
 * A file a commit has not got yet passes there. */
export let probing = (
  run: Run,
  has: (sha: string, file: string) => Promise<boolean>,
): Probe =>
async (sha, them) => {
  let files = [...new Set(them.flatMap((f) => f.file ?? []))]
  let there = await Promise.all(files.map((f) => has(sha, f)))
  files = files.filter((_, i) => there[i])
  let reds = new Set<string>()
  if (files.length) {
    let ran = await run(sha, ['deno', 'task', 'test', ...files])
    if (!ran) return
    let named = ran.out.split('\n').flatMap((l) => red(l) ?? [])
    // Red without naming a test: the runner failed, which says nothing.
    if (ran.code && !named.length) return
    for (let f of named) reds.add(same(f.name))
  }
  for (let f of them.filter((f) => !f.file)) {
    let ran = await run(sha, ['deno', 'task', f.name])
    if (!ran) return
    if (ran.code) reds.add(f.name)
  }
  return them.filter((f) => reds.has(same(f.name)))
}

/** Runs commands on the clone's machine at a commit as it landed, comparing it
 * with `base` as a gate does, until `until` (epoch milliseconds), when one
 * still running is ended. It never runs one here: without the machine nothing
 * is told. */
export let onMachine =
  (base: string, until: number): Run => async (sha, argv) => {
    let left = Math.ceil((until - Date.now()) / 1000)
    if (left <= 0) return
    let text = new TextDecoder(), out = ''
    let code = await elsewhere(['timeout', '-k', '5', `${left}`, ...argv], {
      ...CHECKED,
      from: () => Promise.resolve(sha),
      diff: () => Promise.resolve(new Uint8Array()),
      env: {
        ...CHECKED.env,
        ...argv[2] == 'test' ? {} : { TASKS_TEST_BASE: base },
        NO_COLOR: '1',
      },
      whole: false,
      write: (bytes) => {
        out += text.decode(bytes, { stream: true })
        return Promise.resolve()
      },
      say: (line) => console.error(line.replace('; running here', '')),
      // A wait for room there ends with the search's time.
      pause: (ms) =>
        Date.now() > until
          ? Promise.reject(new Error('no room in time'))
          : sleep(ms),
    })
    // `timeout` answers 124, or 137 where it had to kill: nothing was told.
    return code == undefined || code == 124 || code == 137
      ? undefined
      : { code, out }
  }
