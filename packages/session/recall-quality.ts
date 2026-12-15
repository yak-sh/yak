import type { Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { RecallCounts } from '@yaks/memory/earlier'
import { line } from '@yaks/query'

let DAY = 86_400_000
let RECENT = 30
let HISTORY = 100
let MIN_HISTORY = 40
let KINDS = ['words', 'memories', 'decisions', 'designs'] as const

type Sample = RecallCounts & { at: string }
type Kind = keyof RecallCounts

let rate = (rows: Sample[], kind: Kind) =>
  rows.filter((sample) => sample[kind] > 0).length / rows.length

/** Watch the session entries, comparing the last 30 eligible notes from the
 * past day with the preceding week. A kind can be uncommon on a healthy
 * hook, so watch only kinds with an established history of appearing. */
export let recallQuality = (
  g: Graph,
  person: string,
  report: NonNullable<Host['report']>,
) => {
  let active = new Set<Kind>()
  return async (now: number): Promise<void> => {
    let week = new Date(now - 7 * DAY).toISOString()
    let today = new Date(now - DAY).toISOString()
    let rows = await g.read(
      line`.prompt_recall.person=${person} .prompt_recall.at>=${week} .prompt_recall.at<=${
        new Date(now).toISOString()
      } .prompt_recall.attempted=true .order=-prompt_recall.at .limit=${
        RECENT + HISTORY
      } .fields=prompt_recall`,
    )
    let samples = rows.map((b) => b.prompt_recall as Sample)
    let recent = samples.slice(0, RECENT)
    let older = samples.slice(RECENT)
    let start = recent.at(-1)?.at
    if (
      !start || recent.length < RECENT || start < today ||
      older.length < MIN_HISTORY
    ) return
    for (let kind of KINDS) {
      let baseline = rate(older, kind)
      let current = rate(recent, kind)
      if (baseline < .30 || current > baseline / 4) {
        active.delete(kind)
        continue
      }
      if (active.has(kind)) continue
      await report(
        new Error(
          `Prompt recall returns fewer ${
            kind == 'words' ? 'earlier words' : kind
          }`,
        ),
        {
          fault: `prompt-recall-quality-${kind}`,
          windowStart: start,
          during: { kind: 'recall' },
          tags: {
            step: 'recall quality',
            kind,
            baseline,
            current,
            recent_prompts: recent.length,
            baseline_prompts: older.length,
          },
        },
      )
      active.add(kind)
    }
  }
}
