/** Every attempt a trial returned, laid out by its inputs: for each skill its
 * rounds develop (or each round that develops none), each case's attempts grouped by what they were run with
 * (variant, model, persona and tools), with how many passed, the tokens and
 * dollars they spent, which variant is the skill's adopted text and which
 * inputs did best on the case. Read from rows, never stored; ./grid-page.ts
 * draws it.
 * @module
 */
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { counted } from './behavior.ts'
import { standing } from './contest.ts'
import { wilson } from './verdict.ts'

/** What one attempt was run with. */
export type Inputs = {
  variant: Eid
  model?: Eid
  persona?: Eid
  tools?: string[]
}

/** The attempts at one case (or at every case, in `overall`) under one set
 * of inputs. */
export type Row = Inputs & {
  /** the attempts, oldest first, each with whether it passed: undefined
   * where nothing grades it */
  runs: { eid: Eid; passed?: boolean }[]
  passed: number
  /** attempts graded, of `runs`; a benchmark run's score counts each of
   * its questions */
  graded: number
  /** input and output tokens of the attempts that reported usage */
  tokens: number
  /** attempts that reported usage, counted as `graded` counts them */
  used: number
  dollars: number
}

/** A case's rows, best first, and the best of them: the row holding the
 * case's standing best result (its newest `best{case}`, ./contest.ts) where
 * one holds it, else the first row where more than one was graded. */
export type Case = { case: Eid; rows: Row[]; best?: Row }

/** One skill's grid, or one round's where it develops no skill. */
export type Group = {
  /** the skill its rounds develop */
  skill?: Eid
  /** the round, where it develops no skill */
  round?: Eid
  /** the variant that is the skill's text now: the latest adopted */
  adopted?: Eid
  /** each set of inputs across every case */
  overall: Row[]
  cases: Case[]
}

let comp = (b: Bundle | undefined, key: string) => (b?.[key] ?? {}) as Comp
let id = (v: unknown) => typeof v == 'string' && v ? v : undefined

/** What an attempt was run with, as one key. */
export let inputsKey = (i: Inputs): string =>
  [i.variant, i.model ?? '', i.persona ?? '', (i.tools ?? []).join(',')]
    .join(' ')

/** Whether an attempt passed: a behavior attempt by its own grade, a
 * benchmark attempt by its judges' (every one of them), and undefined for
 * one nothing grades. */
/// passOf({ entity: { eid: 'w' }, writing: { output: { behavior: 'pass' } } }, []) -> true
/// passOf({ entity: { eid: 'w' }, writing: { output: { behavior: 'incomplete' } } }, []) -> false
/// passOf({ entity: { eid: 'w' }, writing: {} }, [false, true]) -> false
/// passOf({ entity: { eid: 'w' }, writing: { output: { headline: 'x' } } }, []) -> undefined
export let passOf = (w: Bundle, grades: boolean[]): boolean | undefined => {
  let said = (comp(w, 'writing').output as Comp | undefined)?.behavior
  if (typeof said == 'string') return said == 'pass'
  return grades.length ? grades.every(Boolean) : undefined
}

/** A row's pass share's 95% lower bound, the share it can claim at the
 * attempts made: how rows are ranked, so two passes of two is not taken
 * over nine of ten. */
let floor = (r: Row) => r.graded ? wilson(r.passed, r.graded)[0] : -1
let mean = (r: Row) => r.used ? r.tokens / r.used : Infinity

/** Better first: the higher floor, then fewer tokens an attempt, then more
 * attempts. */
let rank = (a: Row, b: Row) =>
  floor(b) - floor(a) || mean(a) - mean(b) || b.runs.length - a.runs.length

/** What an attempt counts toward its row, as passed of graded: its own
 * count (./behavior.ts `counted`: a behavior attempt, a benchmark run's
 * score), else its judges' verdict as one attempt, else nothing. */
let countOf = (w: Bundle, grades: boolean[]): [number, number] | undefined =>
  counted(comp(w, 'writing')) ??
    (grades.length ? [grades.every(Boolean) ? 1 : 0, 1] : undefined)

let add = (
  rows: Map<string, Row>,
  i: Inputs,
  w: Bundle,
  n?: [number, number],
) => {
  let key = inputsKey(i)
  let row = rows.get(key) ??
    { ...i, runs: [], passed: 0, graded: 0, tokens: 0, used: 0, dollars: 0 }
  rows.set(key, row)
  // A score over many questions neither passed nor failed as one attempt.
  row.runs.push({
    eid: w.entity.eid,
    passed: n?.[1] == 1 ? n[0] == 1 : undefined,
  })
  if (n) {
    row.passed += n[0]
    row.graded += n[1]
  }
  let u = comp(w, 'usage')
  if (typeof u.input_tokens == 'number') {
    row.tokens += u.input_tokens + Number(u.output_tokens ?? 0)
    row.used += n?.[1] ?? 1
  }
  row.dollars += Number(comp(w, 'cost').dollars ?? 0)
}

/** The grid of every returned attempt: `writings` as rows wearing
 * `writing`, `usage` and `cost`; `grades` wearing `grade{attempt, passed}`;
 * `rounds` wearing `round{skill}`; `adopted` the variants wearing
 * `adopted{skill, at}`; `bests` the results wearing `best{case, at}`. A planned attempt (no output and no usage) is left
 * out, as is a person's own (no variant). Groups run most recent first, and
 * so do their cases. */
export let grid = (
  { writings, grades = [], rounds = [], adopted = [], bests = [] }: {
    writings: Bundle[]
    grades?: Bundle[]
    rounds?: Bundle[]
    adopted?: Bundle[]
    bests?: Bundle[]
  },
): Group[] => {
  let judged = new Map<Eid, boolean[]>()
  for (let g of grades) {
    let { attempt, passed } = comp(g, 'grade')
    if (!id(attempt)) continue
    judged.set(attempt as Eid, [...judged.get(attempt as Eid) ?? [], !!passed])
  }
  let skillOf = new Map(
    rounds.map((r) => [r.entity.eid, id(comp(r, 'round').skill)]),
  )
  let now = new Map<Eid, { variant: Eid; at: string }>()
  for (let v of adopted) {
    let { skill, at } = comp(v, 'adopted')
    if (!id(skill)) continue
    let was = now.get(skill as Eid)
    if (!was || String(at ?? '') >= was.at) {
      now.set(skill as Eid, { variant: v.entity.eid, at: String(at ?? '') })
    }
  }
  let at = (w: Bundle) => String(comp(w, 'writing').at ?? '')
  // A skill's rounds are one group; a round of no skill is its own.
  let groupOf = (w: Bundle) => {
    let round = String(comp(w, 'writing').round ?? '')
    let skill = skillOf.get(round)
    return skill ? `skill ${skill}` : `round ${round}`
  }
  let groups = new Map<
    string,
    { overall: Map<string, Row>; cases: Map<Eid, Map<string, Row>> }
  >()
  let returned = writings
    .filter((w) => {
      let c = comp(w, 'writing')
      return id(c.variant) && id(c.case) && (c.output != null || w.usage)
    })
    .sort((a, b) =>
      at(a).localeCompare(at(b)) ||
      Number(comp(a, 'writing').run ?? 0) - Number(comp(b, 'writing').run ?? 0)
    )
  for (let w of returned.toReversed()) {
    let c = comp(w, 'writing'), key = groupOf(w)
    if (!groups.has(key)) {
      groups.set(key, { overall: new Map(), cases: new Map() })
    }
    let cases = groups.get(key)!.cases
    if (!cases.has(c.case as Eid)) cases.set(c.case as Eid, new Map())
  }
  for (let w of returned) {
    let c = comp(w, 'writing')
    let s = groups.get(groupOf(w))!
    let tools = Array.isArray(c.tools) && c.tools.length
      ? (c.tools as string[]).toSorted()
      : undefined
    let inputs: Inputs = {
      variant: c.variant as Eid,
      ...id(c.model) ? { model: c.model as Eid } : {},
      ...id(c.persona) ? { persona: c.persona as Eid } : {},
      ...tools ? { tools } : {},
    }
    let n = countOf(w, judged.get(w.entity.eid) ?? [])
    add(s.overall, inputs, w, n)
    add(s.cases.get(c.case as Eid)!, inputs, w, n)
  }
  return [...groups].map(([key, s]) => {
    let [kind, of] = key.split(' ')
    return {
      [kind]: of,
      ...now.has(of) && kind == 'skill'
        ? { adopted: now.get(of)!.variant }
        : {},
      overall: [...s.overall.values()].sort(rank),
      cases: [...s.cases].map(([kase, rows]) => {
        let ranked = [...rows.values()].sort(rank)
        let held = standing(
          bests.filter((b) => comp(b, 'best').case == kase),
        )
        let graded = ranked.filter((r) => r.graded)
        let best = ranked.find((r) => r.runs.some((w) => w.eid == held)) ??
          (graded.length > 1 ? graded[0] : undefined)
        return { case: kase, rows: ranked, ...best ? { best } : {} }
      }),
    }
  })
}
