/** Where a monitor check runs: on the clone's run machine (bin/elsewhere.ts),
 * so the work the box is busy with neither stops it nor skews it, and on the
 * box only when it has no such machine or cannot reach it. The check there is
 * the one run here (`bench/monitor.ts --check=SUITE`); its outcome comes back
 * as the last line it prints, and its evidence files stay on that machine. */
import { diagnostic } from './diagnostic.ts'
import type { Monitor, Outcome } from './monitor.ts'

let MARK = 'bench outcome: '

/** The line a check run elsewhere answers with, without the samples behind it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { answer } from './away.ts'
 *
 * equal(answer({ verdict: 'loaded' }), 'bench outcome: {"verdict":"loaded"}')
 * ```
 */
export let answer = (outcome: Outcome): string =>
  MARK + JSON.stringify(
    'run' in outcome
      ? { ...outcome, run: { ...outcome.run, benches: [] } }
      : outcome,
  )

/** Run `argv` on the run machine, its output handed to `write`: its exit code,
 * or nothing when it ran nowhere. */
export type Send = (
  argv: string[],
  write: (bytes: Uint8Array) => Promise<void>,
) => Promise<number | undefined>

/** One suite's check on the run machine, or nothing when it ran nowhere. */
export let away = async (
  suite: string,
  send: Send,
  write: (bytes: Uint8Array) => Promise<void>,
): Promise<Outcome | undefined> => {
  let said = '', text = new TextDecoder()
  let code = await send(
    ['deno', 'run', '-A', 'bench/monitor.ts', `--check=${suite}`],
    async (bytes) => {
      said = (said + text.decode(bytes, { stream: true })).slice(-128 * 1024)
      await write(bytes)
    },
  )
  if (code === undefined) return
  if (code == 130) return { verdict: 'deferred' }
  let line = said.split('\n').findLast((l) => l.startsWith(MARK))
  return code || !line
    ? { verdict: 'failed', error: diagnostic(said, code) }
    : JSON.parse(line.slice(MARK.length))
}

/** The monitor's check and load question, over where each check ran. The box's
 * load matters only to a check that ran on it: a busy box is not measured, and
 * a failure from the run machine is that machine's to judge. */
export let placed = (io: {
  away: (suite: string) => Promise<Outcome | undefined>
  here: (suite: string) => Promise<Outcome>
  loaded: () => Promise<boolean>
}): Pick<Monitor, 'check' | 'loaded'> => {
  let local = true
  return {
    check: async (suite) => {
      local = false
      let there = await io.away(suite)
      if (there) return there
      local = true
      return await io.loaded() ? { verdict: 'loaded' } : await io.here(suite)
    },
    loaded: async () => local && await io.loaded(),
  }
}
