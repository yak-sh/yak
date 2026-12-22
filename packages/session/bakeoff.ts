// How the small models on trial (./low-risk.ts) compare with whoever else did
// low-risk work: read from what the graph already records, never stored. A
// task's runs are its `bakeoff` sessions and the landers they handed their
// patches to; it landed where one of those made a commit targeting it. The
// change held where, some days on, the task is still completed, no commit
// reverts it and no failure CI blamed on its landing session
// (`blamed{session}`, @yaks/heal) was filed.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { and, eq, line, list, present } from '@yaks/query'

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp
let str = (v: unknown) => v == null ? '' : String(v)
let num = (v: unknown) => Number(v ?? 0)

/** How long a landed change is watched before it counts as held. */
export let SETTLING = 3 * 24 * 60 * 60_000

/** One model's runs, or the baseline's tasks on one model. */
export type Row = {
  model: string
  /** tasks it ran */
  tasks: number
  /** of those, how many have a commit */
  landed: number
  /** of the landed: kept, undone, or too recent to say */
  held: number
  broke: number
  pending: number
  /** tokens and dollars of its own runs */
  tokens: number
  dollars: number
  /** dollars of the landers that checked and landed its patches */
  landing: number
}

let empty = (model: string): Row => ({
  model,
  tasks: 0,
  landed: 0,
  held: 0,
  broke: 0,
  pending: 0,
  tokens: 0,
  dollars: 0,
  landing: 0,
})

/** The trial's rows, one per model, and the baseline's: low-risk tasks no
 * trial run touched, by the model of the session that landed each. */
export let bakeoff = async (
  g: Graph,
  now: number,
): Promise<{ trial: Row[]; baseline: Row[] }> => {
  let has = (name: string) => !!g.vocab.comp(name)
  if (!has('low_risk') || !has('bakeoff')) return { trial: [], baseline: [] }
  let runs = await g.read(line`.bakeoff&.fields=bakeoff.task`)
  let marked = await g.read(line`.low_risk&.fields=low_risk.model`)
  let tasks = [
    ...new Set([
      ...runs.map((b) => str(comp(b, 'bakeoff').task)),
      ...marked.map((b) => b.entity.eid),
    ]),
  ]
  if (!tasks.length) return { trial: [], baseline: [] }
  let commits = has('commit')
    ? await g.read(
      line`.commit.target=${tasks}&.fields=commit.target,created.at,created.via`,
    )
    : []
  let reverts = commits.length
    ? (await g.read(line`.commit.message~="reverts commit"`))
      .map((b) => str(comp(b, 'commit').message))
    : []
  let vias = [
    ...new Set(commits.map((b) => str(comp(b, 'created').via)).filter(Boolean)),
  ]
  let blamed = new Set(
    has('blamed') && vias.length
      ? (await g.read(line`.blamed.session=${vias}&.fields=blamed.session`))
        .map((b) => str(comp(b, 'blamed').session))
      : [],
  )

  // What a set of sessions asked and spent.
  let spent = async (sessions: Eid[]) => {
    let rows = sessions.length
      ? await g.read(
        line`.entry.session=${sessions}&.usage&.fields=usage,cost.dollars`,
      )
      : []
    return {
      tokens: rows.reduce((n, b) => n + num(comp(b, 'usage').total_tokens), 0),
      dollars: rows.reduce((n, b) => n + num(comp(b, 'cost').dollars), 0),
    }
  }
  let asked = async (session: Eid) =>
    str(
      comp(
        (await g.read(
          line`.entry.session=${session}&.using&.order=entry.seq&.limit=1&?using`,
        ))[0],
        'using',
      ).model,
    )

  let done = new Set(
    (await g.get(tasks, ['completed'])).filter((b) => b?.completed)
      .map((b) => b.entity.eid),
  )
  let trial = new Map<string, Row>()
  let baseline = new Map<string, Row>()
  let names = new Map<string, string>()
  let named = async (model: string) => {
    if (!names.has(model)) {
      let [row] = model ? await g.get([model], ['model']) : []
      names.set(model, str(comp(row, 'model').name) || 'unknown')
    }
    return names.get(model)!
  }
  for (let task of tasks) {
    let own = runs.filter((b) => comp(b, 'bakeoff').task == task)
      .map((b) => b.entity.eid)
    let landers = own.length && has('lands')
      ? (await g.read(and(present('lands'), eq('lands.from', list(...own)))))
        .map((b) => b.entity.eid)
      : []
    // A later run on another model landing the task is not the trial's.
    let commit = commits.find((b) =>
      comp(b, 'commit').target == task &&
      (!own.length ||
        [...own, ...landers].includes(str(comp(b, 'created').via)))
    )
    let via = str(comp(commit, 'created').via)
    // A task nobody tried and nothing landed says nothing about anyone.
    if (!own.length && !via) continue
    let model = await named(await asked(own[0] ?? via))
    let rows = own.length ? trial : baseline
    let row = rows.get(model) ?? empty(model)
    rows.set(model, row)
    row.tasks++
    let cost = await spent(own.length ? own : [via])
    row.tokens += cost.tokens
    row.dollars += cost.dollars
    if (landers.length) row.landing += (await spent(landers)).dollars
    if (!commit) continue
    row.landed++
    let young = now - Date.parse(str(comp(commit, 'created').at)) < SETTLING
    if (
      reverts.some((m) => m.includes(commit.entity.eid)) || blamed.has(via)
    ) row.broke++
    else if (young) row.pending++
    else if (done.has(task)) row.held++
    else row.broke++
  }
  return { trial: [...trial.values()], baseline: [...baseline.values()] }
}

/** The report as a person reads it: one line a model. */
export let told = (
  { trial, baseline }: { trial: Row[]; baseline: Row[] },
): string => {
  let row = (r: Row) =>
    `${r.model}: ${r.tasks} tasks, ${r.landed} landed (${r.held} held, ` +
    `${r.broke} broke, ${r.pending} pending), ${r.tokens} tokens, ` +
    `$${r.dollars.toFixed(2)} in runs` +
    (r.landing ? `, $${r.landing.toFixed(2)} in landers` : '')
  return [
    'Trial:',
    ...trial.length ? trial.map(row) : ['no runs yet'],
    'Baseline (low-risk tasks outside the trial):',
    ...baseline.length ? baseline.map(row) : ['none landed yet'],
  ].join('\n')
}
