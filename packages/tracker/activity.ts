// A bounded summary of recent hits. A busy minute contributes at most twenty
// hits to triage, regardless of how many times a page repeats the error.
export const MINUTE = 60_000
export const WINDOW = 5
const CAP = 20

type Minutes = Record<string, number>

export let minutes = (through: number, ...samples: unknown[]): Minutes => {
  let end = Math.floor(through / MINUTE)
  let kept: Minutes = {}
  for (let sample of samples) {
    for (let [minute, hits] of Object.entries((sample ?? {}) as Minutes)) {
      if (+minute <= end && +minute > end - WINDOW) {
        kept[minute] = Math.min(CAP, (kept[minute] ?? 0) + hits)
      }
    }
  }
  return kept
}

export let minuteHit = (at: number, hits: number): Minutes =>
  Number.isFinite(at) ? { [Math.floor(at / MINUTE)]: hits } : {}

export let minuteRate = (samples: unknown, now: number): number =>
  Object.values(minutes(now, samples)).reduce((sum, hits) => sum + hits, 0) /
  WINDOW
