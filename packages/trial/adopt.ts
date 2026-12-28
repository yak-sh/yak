/**
 * Adoptions: each change a trial decided, kept as a row a person can audit.
 *
 * Adopting a round's variant writes its `sets` where the fleet reads them (a
 * persona's documents, the model a role reads, a technique's switch), or,
 * where it has none, sets its skill's instructions to the variant's text; and
 * marks the variant `adopted{skill}`. Adopting a contest's candidate
 * marks it its case's `best{case}`. Either writes
 * `adoption{what, round, target, from, to, before, after, verdict}` beside
 * it, titled with what changed in a few words, so the change, the text before
 * and after, and the verdict that decided it stay readable after the skill
 * moves on. An adoption of `sets` keeps them, and the rows that put back what
 * they wrote over (./adoption.ts `restoring`), read just before. Who adopted
 * it and when are its stamps.
 *
 * A revert is the same change backwards (./adoption.ts `reverting`).
 *
 * `adoptWin` is a behavior round adopting its own win once it owes nothing:
 * of the variants that beat the bar it stated (./verdict.ts `won`), the one
 * with the smallest instructions that has passed the critical and regression
 * cases it answers for (./cases.ts `unrun`).
 *
 * @module
 */
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { mint } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { line } from '@yaks/query'
import { behaviorOf } from './behavior.ts'
import { outcome, rubricOf, standing } from './contest.ts'
import { find, gather, keyed } from './round.ts'
import { toAsk } from './arms.ts'
import { told } from './bearing.ts'
import { standings, unrun } from './cases.ts'
import { PASSES } from './count.ts'
import { evidence } from './evidence.ts'
import { barOf, verdicts, winners } from './verdict.ts'
import { restoring, verdictLine, type What } from './adoption.ts'

/** The rows that adopt: `clear` takes off a mark first, so it is stamped
 * anew by whoever writes `rows`; `said` is what to tell them. */
export type Adopting = { clear: Bundle[]; rows: Bundle[]; said: string }

let comp = (b: Bundle | undefined, key: string) => (b?.[key] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)
let title = (b: Bundle | undefined) => str(comp(b, 'doc').title)

// The model a variant asks: its own, else its round's.
let model = (v: Bundle | undefined, head: Bundle) => {
  let u = comp(v?.using ? v : head, 'using')
  return [u.provider, u.model, u.effort].map(str).join(' ')
}

/** The rows that adopt a round's `variant` as its skill's text, or a
 * contest's candidate as its case's best, with the adoption row at `eid`. */
export let adopting = async (
  graph: Graph,
  round: string,
  variant?: string,
  eid: Eid = mint(),
): Promise<Adopting> => {
  let r = await find(graph, round)
  let [head] = await graph.get([r])
  if (head?.contest) {
    let { case: c, candidate } = head.contest as Record<string, Eid>
    let [kase] = await graph.get([c], ['case', 'rubric', 'doc'])
    let rubric = rubricOf(kase)
    let o = rubric && outcome(await gather(graph, r), rubric)
    let from = standing(
      await graph.read(line`.best .best.case=${c} .fields=best.case,best.at`),
    )
    let entity = { eid: candidate }
    return {
      clear: [{ entity, best: null }],
      rows: [
        { entity, best: { case: c } },
        {
          entity: { eid },
          adoption: {
            what: 'best',
            round: r,
            target: c,
            ...from ? { from } : {},
            to: candidate,
            ...o
              ? {
                verdict: {
                  win: o.win,
                  dimensions: Object.fromEntries(
                    o.dimensions.map((d) => [d.name, d.call]),
                  ),
                },
              }
              : {},
          },
          doc: { title: `A new best of ${title(kase) || c}` },
        },
      ],
      said: `${candidate} is now the best of ${
        title(kase) || c
      }: the next candidate is matched against it.${
        o && !o.win ? ' It had not won on the dimensions that matter.' : ''
      }`,
    }
  }
  let all = await gather(graph, r)
  let skill = str(comp(all.find((b) => b.round), 'round').skill)
  if (!skill) throw new Refused(`${round} develops no skill`)
  let label = await keyed(graph, all)
  let word = str(variant)
  let v = all.find((b) =>
    b.variant && (b.entity.eid == word || label(b) == word)
  )
  if (!v) throw new Refused(`${round} compared no variant ${word}`)
  let after = str(comp(v, 'variant').body)
  let sets = comp(v, 'variant').sets as Bundle[] | undefined
  if (!sets && !after.trim()) {
    throw new Refused(
      `${
        label(v)
      } has no text, and a skill's next version needs its instructions`,
    )
  }
  let behavior = behaviorOf(head)
  let { bar, late } = barOf(head, all)
  let [held] = await graph.get([skill], ['content', 'doc'])
  // What it replaces: the setup the bar names as current, else the
  // variant that was the skill's text.
  let was = behavior && bar ? bar.against : (await graph.read(
    line`.adopted .adopted.skill=${skill} .fields=adopted.at,variant.body`,
  )).sort((a, b) =>
    str(comp(b, 'adopted').at).localeCompare(str(comp(a, 'adopted').at))
  )[0]?.entity.eid
  let from = was
    ? all.find((b) => b.entity.eid == was) ?? (await graph.get([was]))[0]
    : undefined
  let before = behavior && from?.variant
    ? str(comp(from, 'variant').body)
    : str(comp(held, 'content').body)
  let what: What = from && model(from, head) != model(v, head)
    ? 'model'
    : behavior
    ? 'persona'
    : 'instruction'
  let found = bar && !late &&
    verdicts(bar, all).find((x) => x.variant == v.entity.eid)
  let verdict = found ? (({ variant: _, ...rest }) => rest)(found) : undefined
  let restores = sets &&
    restoring(sets, await graph.get(sets.map((b) => b.entity.eid)))
  return {
    clear: [{ entity: v.entity, adopted: null }],
    rows: [
      ...sets ?? [{ entity: { eid: skill }, content: { body: after } }],
      { entity: v.entity, adopted: { skill } },
      {
        entity: { eid },
        adoption: {
          what,
          round: r,
          target: sets?.[0]?.entity.eid ?? skill,
          ...from ? { from: from.entity.eid } : {},
          to: v.entity.eid,
          before,
          after,
          ...verdict ? { verdict } : {},
          ...sets ? { sets, restores } : {},
        },
        doc: {
          title: `${title(v) || label(v)}, for ${title(held) || skill}`,
        },
      },
    ],
    said: sets
      ? `${label(v)} is in place: ${
        sets.length
          ? `${sets.length} row${
            sets.length == 1 ? '' : 's'
          } written where the fleet reads ${
            sets.length == 1 ? 'it' : 'them'
          }, and trial_revert puts back what they replaced.`
          : 'it changes nothing that runs.'
      }`
      : `${
        label(v)
      } is now the skill's text, its next version. Where the skill is published, publish it again to offer this version; it is reviewed first.`,
  }
}

/** Adopts a behavior round's win, once it owes nothing and adopted nothing
 * yet, unless its bar is a bisection's probe: says what it adopted, or, where
 * a win has yet to pass the cases that would tell, which those are. A run
 * asked for fewer than `PASSES` is a diagnostic, and adopts nothing on them. */
export let adoptWin = async (
  graph: Graph,
  round: Eid,
  asked: number = PASSES,
): Promise<string | undefined> => {
  let passes = Math.max(asked, PASSES)
  let all = await gather(graph, round, true)
  let rows = new Map(all.map((b) => [b.entity.eid, b]))
  let head = rows.get(round)
  if (!head || !behaviorOf(head)) return
  if (toAsk(all.filter((b) => b.writing), rows, passes).length) return
  let { bar, late } = barOf(head, all)
  let wins = bar && !late && !bar.probe ? winners(bar, all, passes) : []
  if (!bar || !wins.length) return
  let had = await graph.read(
    line`.adoption .adoption.round=${round} .limit=1 .fields=entity.eid`,
  )
  if (had.length) return
  let ran = await evidence(graph)
  let stands = standings(ran, told(ran, passes), passes)
  let checked = wins.map((w) => ({
    variant: w.variant,
    ...unrun(ran, stands, {
      round,
      variant: w.variant,
      against: bar.against,
      passes,
    }),
  }))
  let win = checked.find((c) => c.telling && !c.left.length)
  if (win) {
    let a = await adopting(graph, round, win.variant)
    await graph.apply(a.clear)
    await graph.apply(a.rows)
    return `A win against the bar: ${a.said}`
  }
  let cases = new Map(
    (await graph.get([
      ...new Set(checked.flatMap((c) => c.left.map((l) => l.case))),
    ], ['doc'])).map((b) => [b.entity.eid, title(b)]),
  )
  return checked.map((c) =>
    `${
      title(rows.get(c.variant)) || c.variant
    } beats the bar and is not adopted: ${
      c.telling
        ? `it has yet to pass ${
          c.left.map((l) => `${cases.get(l.case) || l.case} on ${l.model}`)
            .join(', ')
        }`
        : 'no critical or regression case ran (`yak trial cases`)'
    }`
  ).join('\n')
}

/** The adoptions since `since`, newest first, a line each: what changed,
 * its verdict, who and when, and whether it was reverted. */
export let adopted = async (
  graph: Graph,
  since: string,
  name: (eid: Eid) => Promise<string> = (e) => Promise.resolve(e),
): Promise<string[]> => {
  let rows = (await graph.read(
    line`.adoption .adoption.at>=${since} .fields=adoption,doc.title`,
  )).sort((a, b) =>
    str(comp(b, 'adoption').at).localeCompare(str(comp(a, 'adoption').at))
  )
  let undone = new Set(
    (await graph.read(line`.adoption.reverts .fields=adoption.reverts`))
      .map((b) => str(comp(b, 'adoption').reverts)),
  )
  return Promise.all(rows.map(async (b) => {
    let { at, by } = comp(b, 'adoption')
    return [
      title(b),
      verdictLine(comp(b, 'adoption').verdict as Comp | undefined),
      `${by ? await name(str(by)) : 'nobody'}, ${str(at).slice(0, 10)}`,
      undone.has(b.entity.eid) ? 'reverted' : '',
    ].filter(Boolean).join(' · ')
  }))
}
