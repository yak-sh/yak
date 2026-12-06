/**
 * Qualitative cases: a fixed prompt whose result people judge, not its calls.
 * A case wearing `rubric{questions, matter}` asks one question per dimension
 * (looks, ease, clarity). Each candidate's result (a model's, a persona's, a
 * technique's) is set against the case's standing best in a match round
 * (./match.ts), blind, one pair under each question: a contest, its round
 * wearing `contest{case, best, candidate}`.
 *
 * The standing best is the result whose `best{case}` mark is newest. The
 * outcome is read from the round's rows per dimension, never stored: better,
 * worse, the same, or not told yet, from each person's taps and the verdicts
 * of each judge that passed the round's known answers. A win (better on a
 * dimension that matters, worse on none, and every one that matters told) is
 * what makes the candidate the next best.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { contested, outcome } from '@yaks/trial/contest'
 *
 * let rubric = { questions: { looks: 'Which looks better?' } }
 * let made = contested({ key: 'r', title: 'R', kase: 'c', best: 'b', candidate: 'n', rubric })
 * let pair = made.find((b) => b.pair)!
 * let tap = { entity: { eid: 't' }, created: { by: 'ada' },
 *   preference: { first: 'b', second: 'n', chose: 'n', pair: pair.entity.eid } }
 * equal(outcome([...made, tap], rubric).win, true)
 * ```
 *
 * @module
 */
import type { Bundle, Eid } from '@yaks/graph'
import { type Match, matched, places } from './match.ts'

/** What a qualitative case asks of each result: one question per dimension,
 * by its name, and the dimensions a win must hold (every one, where none is
 * named). */
export type Rubric = { questions: Record<string, string>; matter?: string[] }

/** A contest to plan: the round's key and title, the case, its standing best
 * and the candidate's result, by eid, the case's rubric, and a judge to
 * compare each pair as well (./match.ts). */
export type Contest = {
  key: string
  title: string
  kase: Eid
  best: Eid
  candidate: Eid
  rubric: Rubric
  judge?: Match['judge']
}

let comp = (b: Bundle | undefined, name: string) =>
  (b?.[name] ?? {}) as Record<string, unknown>

/** A case's rubric, or nothing where it is no qualitative case. */
export let rubricOf = (kase: Bundle | undefined): Rubric | undefined => {
  let r = kase?.rubric as Rubric | undefined
  return r?.questions && Object.keys(r.questions).length ? r : undefined
}

/// standing([{ entity: { eid: 'a' }, best: { case: 'c', at: '2026-01-01' } }, { entity: { eid: 'b' }, best: { case: 'c', at: '2026-02-01' } }]) -> 'b'
/** The standing best of a case: of the results marked `best`, the newest. */
export let standing = (bests: Bundle[]): Eid | undefined =>
  bests.filter((b) => b.best).sort((x, y) =>
    String(comp(y, 'best').at).localeCompare(String(comp(x, 'best').at))
  )[0]?.entity.eid

/** The rows of a contest, as one batch: a match round of the candidate
 * against the best under each of the rubric's questions, the round naming
 * the case and both sides. Planning again lands on the same rows. */
export let contested = (c: Contest): Bundle[] =>
  matched({
    key: c.key,
    title: c.title,
    sides: [c.best, c.candidate],
    questions: Object.values(c.rubric.questions),
    judge: c.judge,
  }).map((b) =>
    b.round
      ? {
        ...b,
        contest: { case: c.kase, best: c.best, candidate: c.candidate },
      }
      : b
  )

/** How the candidate did against the best under one dimension's question. */
export type Call = 'better' | 'worse' | 'same' | 'untold'

/** One dimension of a contest: its name and question, whether a win must
 * hold it, the call, and the picks it rests on. */
export type Dimension = {
  name: string
  question: string
  matters: boolean
  call: Call
  won: number
  lost: number
  picks: number
}

/** A contest's outcome: each dimension, and whether the candidate won. */
export type Outcome = { dimensions: Dimension[]; win: boolean }

/** The outcome of a contest round, read from its rows: under each question,
 * the picks the candidate won against those the best won, a pick of neither
 * counting for the same. */
export let outcome = (all: Bundle[], rubric: Rubric): Outcome => {
  let { best, candidate } = comp(all.find((b) => b.contest), 'contest')
  let placed = places(all)
  let under = (side: unknown, question: string) =>
    placed.find((p) => p.eid == side)?.rated.find((r) => r.question == question)
  let matter = new Set(rubric.matter?.length ? rubric.matter : [])
  let dimensions = Object.entries(rubric.questions).map(
    ([name, question]): Dimension => {
      let mine = under(candidate, question)
      let won = mine?.won ?? 0
      let lost = under(best, question)?.won ?? 0
      let picks = mine?.picks ?? 0
      return {
        name,
        question,
        matters: !matter.size || matter.has(name),
        call: !picks
          ? 'untold'
          : won > lost
          ? 'better'
          : won < lost
          ? 'worse'
          : 'same',
        won,
        lost,
        picks,
      }
    },
  )
  let held = dimensions.filter((d) => d.matters)
  return {
    dimensions,
    win: held.every((d) => d.call != 'untold' && d.call != 'worse') &&
      held.some((d) => d.call == 'better'),
  }
}

/** A contest's outcome as text: a line per dimension, then what follows. */
export let told = (o: Outcome, round: string): string =>
  [
    'Against the standing best:',
    ...o.dimensions.map((d) =>
      `- ${d.name}${d.matters ? '' : ' (does not matter)'}: ${
        d.call == 'untold'
          ? 'not told yet'
          : `${d.call}, chosen in ${d.won} of ${d.picks} picks, the best in ${d.lost}`
      }`
    ),
    o.win
      ? `A win: trial_adopt ${round} makes it the standing best.`
      : o.dimensions.some((d) => d.matters && d.call == 'untold')
      ? 'Not decided until every dimension that matters is told.'
      : 'No win: the best stands.',
  ].join('\n')
