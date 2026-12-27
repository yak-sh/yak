// A workflow as a person reads it: its map, laid out in stages, and its cases
// moving through. Pure: a host reads the rows (the steps the workflow
// contains, their `requires` edges, its cases, the rows made for them, the
// answers to their calls and the step runs that failed) and hands them here.
//
// Where a case is follows from what was made for it: the steps it reached
// (they made a row for it) that no step it reached follows, and any step
// whose call or task for it is still open, or whose call or run failed. It is
// done when nothing holds it, nothing failed and nothing follows where it
// stands. A failed call its step has made again since is no longer a failure.

import { type Bundle, type Comp, type Eid, identityEid } from '@yaks/graph'
import { faulted, faultOf } from '@yaks/tools/result'
import { occurrenceOf } from '@yaks/wake'
import type { Vocab } from '@yaks/vocab'
import { CASE, type Feed, feeds, type Mapped } from './map.ts'

/** A step on the map: its eid, its name and the steps that feed it. */
export type Placed = { eid: Eid; title: string; after: Eid[] }

/** What failed for a case: the step, what it said, and either the call it made
 * that failed or was interrupted (`row`), or its own failed run (`run`, the
 * `effect` row, which @yaks/effects retries). */
export type Failure = { step: Eid; said: string; row?: Eid; run?: Eid }

/** One case, read: the item it is for, what each step made for it and which
 * of those rows are outdated, the steps it stands at, the open calls and tasks
 * holding it, what failed, and whether it is done. A step whose run failed
 * before it wrote anything has a case here with nothing made: the one the
 * run would have opened. */
export type Read = {
  eid: Eid
  item: Eid
  made: Record<Eid, Bundle[]>
  outdated: Eid[]
  at: Eid[]
  held: Bundle[]
  failed: Failure[]
  done: boolean
}

/** What a step has: the cases not done standing at it, the cases it made
 * rows for, and how many of its rows are outdated. */
export type Count = { at: number; made: number; outdated: number }

/** A workflow read whole. */
export type Flow = {
  stages: Placed[][]
  feeds: Feed[]
  cases: Read[]
  counts: Record<Eid, Count>
}

/** The rows a flow is read from. */
export type Rows = {
  /** the workflow, which names the case a failed run never opened */
  workflow?: Eid
  /** the step rows the workflow contains */
  steps: Bundle[]
  /** `requires` edges, from a step to a step it waits for */
  requires?: Bundle[]
  /** its cases, in the order they are listed */
  cases?: Bundle[]
  /** the rows made for them, each carrying `made{case, step}` */
  made?: Bundle[]
  /** the results answering calls among them, and the faults failed ones left */
  results?: Bundle[]
  /** the failed `effect` rows of `step_run` and `step_fire`, and the
   * `step_due{step, binding}` each `step_run` targets */
  failed?: Bundle[]
  /** the rows made before their step's last edit */
  outdated?: Eid[]
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''

/** A step's name: its title, else its match. */
/// named({ entity: { eid: 's' }, step: { match: '$o .order' } }) -> '$o .order'
export let named = (b: Bundle): string =>
  str(comp(b, 'doc').title) || str(comp(b, 'step').match) || b.entity.eid

/** What a call that failed or was interrupted said, given its answers (its
 * result and the fault aimed at it); nothing for any other call. */
export let fault = (call: Bundle, answers: Bundle[]): string | undefined => {
  let id = call.entity.eid
  let landed = [call, ...answers]
  if (!faulted(landed, id)) return undefined
  // A lone refusal is kept on the result itself (@yaks/tools `ridden`).
  let from = faultOf(landed, id) ?? answers.find((b) => b.refusal)
  return str(comp(from, 'content').body) ||
    (call.interrupted ? 'interrupted' : 'failed')
}

// The calls their step made again for the same case and binding: a later
// write's rows stand for an earlier one's.
let remade = (rows: Bundle[]): Set<Eid> => {
  let at = (b: Bundle) => str(comp(b, 'created').at)
  let of = (b: Bundle) => {
    let m = comp(b, 'made')
    return JSON.stringify([m.case, m.step, m.binding])
  }
  let last = new Map<string, string>()
  for (let b of rows) {
    if (at(b) > (last.get(of(b)) ?? '')) last.set(of(b), at(b))
  }
  return new Set(
    rows.filter((b) => at(b) < (last.get(of(b)) ?? ''))
      .map((b) => b.entity.eid),
  )
}

// Each failed run of these steps: the case it was for, as the runner picks it
// (./run.ts `caseOf`), and the item to name that case by. A failed firing
// recorded nothing, so its case is named by the step that fired.
type Lost = { eid: Eid; item: Eid; failure: Failure }
let lost = (rows: Rows): Lost[] => {
  let w = rows.workflow ?? ''
  let steps = new Map(rows.steps.map((b) => [b.entity.eid, b]))
  let dues = new Map(
    (rows.failed ?? []).filter((b) => b.step_due)
      .map((b) => [b.entity.eid, comp(b, 'step_due')]),
  )
  let within = new Map(
    (rows.made ?? []).map((b) => [b.entity.eid, str(comp(b, 'made').case)]),
  )
  return (rows.failed ?? []).filter((b) => b.effect).flatMap((b): Lost[] => {
    let e = comp(b, 'effect')
    let due = dues.get(str(e.target))
    let step = str(due ? due.step : e.target)
    if (!steps.has(step)) return []
    let failure = {
      step,
      said: str(e.error) || 'failed',
      run: b.entity.eid,
    }
    if (!due) {
      let at = str(comp(steps.get(step), 'fired').at)
      let eid = identityEid(CASE, [w, occurrenceOf(step, at)])
      return [{ eid, item: step, failure }]
    }
    let ids = ((due.binding ?? []) as Eid[]).filter((x) => x)
    let eid = ids.map((id) => within.get(id)).find((c) => c) ??
      rows.cases?.find((c) => comp(c, CASE).for == ids[0])?.entity.eid ??
      identityEid(CASE, [w, ids[0] ?? ''])
    return [{ eid, item: ids[0] ?? step, failure }]
  })
}

/** Whether a row holds its case: a call nothing answered yet, or a task not
 * completed or cancelled. */
export let open = (b: Bundle, answered: Set<Eid>): boolean =>
  b.call
    ? !answered.has(b.entity.eid)
    : !!b.task && !b.completed && !b.cancelled

// Steps in stages: the first those nothing feeds, each later one those whose
// feeders all stand in the stages before. Steps feeding each other in a loop
// make a last stage, so every step is drawn.
let layer = (ids: Eid[], into: Map<Eid, Eid[]>): Eid[][] => {
  let stages: Eid[][] = [], placed = new Set<Eid>()
  let left = ids
  while (left.length) {
    let ready = left.filter((s) => into.get(s)!.every((f) => placed.has(f)))
    if (!ready.length) ready = left
    stages.push(ready)
    for (let s of ready) placed.add(s)
    left = left.filter((s) => !placed.has(s))
  }
  return stages
}

/**
 * The workflow `rows` hold, read: its map in stages and its cases, each with
 * where it stands. `vocab` lets a reference a step's match follows say what it
 * needs (`feeds`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { flow } from '@yaks/workflow'
 *
 * let step = (eid: string, match: string, write: object[]) =>
 *   ({ entity: { eid }, step: { match, write } })
 * let read = flow({
 *   steps: [
 *     step('pack', '$o .order', [{ entity: { eid: '$t' }, task: {} }]),
 *     step('ship', '$t .task .completed', [{ entity: { eid: '$s' }, shipped: {} }]),
 *   ],
 *   cases: [{ entity: { eid: 'c1' }, workflow_case: { workflow: 'w', for: 'o1' } }],
 *   made: [{ entity: { eid: 't1' }, task: {}, made: { case: 'c1', step: 'pack' } }],
 * })
 * equal(read.stages.map((s) => s.map((p) => p.eid)), [['pack'], ['ship']])
 * equal(read.cases[0].at, ['pack'])
 * equal(read.cases[0].held.map((b) => b.entity.eid), ['t1'])
 * equal(read.counts.pack, { at: 1, made: 1, outdated: 0 })
 * ```
 */
export let flow = (rows: Rows, vocab?: Vocab): Flow => {
  let ids = rows.steps.map((b) => b.entity.eid)
  let within = new Set(ids)
  let waits = new Map(ids.map((s) => [s, [] as Eid[]]))
  for (let e of rows.requires ?? []) {
    let { from, to } = comp(e, 'edge') as { from?: Eid; to?: Eid }
    if (from && to && within.has(from) && within.has(to)) {
      waits.get(from)!.push(to)
    }
  }
  let mapped: Mapped[] = rows.steps.map((b) => ({
    eid: b.entity.eid,
    match: str(comp(b, 'step').match),
    write: (comp(b, 'step').write ?? []) as Bundle[],
    requires: waits.get(b.entity.eid),
  }))
  let fed = feeds(mapped, vocab).filter((f) => within.has(f.from))
  let into = new Map(ids.map((s) => [s, [] as Eid[]]))
  let next = new Map(ids.map((s) => [s, [] as Eid[]]))
  for (let f of fed) {
    if (!into.get(f.to)!.includes(f.from)) into.get(f.to)!.push(f.from)
    if (!next.get(f.from)!.includes(f.to)) next.get(f.from)!.push(f.to)
  }
  let titles = new Map(rows.steps.map((b) => [b.entity.eid, named(b)]))
  let stages = layer(ids, into).map((stage) =>
    stage.map((eid) => ({
      eid,
      title: titles.get(eid)!,
      after: into.get(eid)!,
    }))
  )

  let answers = new Map<Eid, Bundle[]>()
  for (let r of rows.results ?? []) {
    let c = str(comp(r, 'result').call) || str(comp(r, 'output').source)
    answers.set(c, [...answers.get(c) ?? [], r])
  }
  let answered = new Set(
    (rows.results ?? []).map((r) => str(comp(r, 'result').call)),
  )
  let faults = new Map<Eid, string>()
  for (let b of rows.made ?? []) {
    let said = b.call && fault(b, answers.get(b.entity.eid) ?? [])
    if (said) faults.set(b.entity.eid, said)
  }
  // Cut off or failed, a call waits for no answer.
  for (let c of faults.keys()) answered.add(c)
  for (let b of remade(rows.made ?? [])) faults.delete(b)
  let runs = lost(rows)
  let byCase = new Map<Eid, Bundle[]>()
  for (let b of rows.made ?? []) {
    let c = str(comp(b, 'made').case)
    byCase.set(c, [...byCase.get(c) ?? [], b])
  }
  let stale = new Set(rows.outdated ?? [])
  let counts: Record<Eid, Count> = Object.fromEntries(
    ids.map((s) => [s, { at: 0, made: 0, outdated: 0 }]),
  )
  for (let b of rows.made ?? []) {
    let s = str(comp(b, 'made').step)
    if (counts[s] && stale.has(b.entity.eid)) counts[s].outdated++
  }

  let known = new Set((rows.cases ?? []).map((b) => b.entity.eid))
  let unopened = new Map(
    runs.filter((r) => !known.has(r.eid)).map((r) => [r.eid, r.item]),
  )
  let standing = [
    ...(rows.cases ?? []).map((b) => ({
      eid: b.entity.eid,
      item: str(comp(b, CASE).for),
    })),
    ...[...unopened].map(([eid, item]) => ({ eid, item })),
  ]
  let cases = standing.map(({ eid, item }): Read => {
    let made: Record<Eid, Bundle[]> = {}
    for (let row of byCase.get(eid) ?? []) {
      let s = str(comp(row, 'made').step)
      ;(made[s] ??= []).push(row)
    }
    let held = (byCase.get(eid) ?? []).filter((r) => open(r, answered))
    let failed: Failure[] = [
      ...(byCase.get(eid) ?? []).filter((r) => faults.has(r.entity.eid))
        .map((r) => ({
          step: str(comp(r, 'made').step),
          said: faults.get(r.entity.eid)!,
          row: r.entity.eid,
        })),
      ...runs.filter((r) => r.eid == eid).map((r) => r.failure),
    ]
    let failing = new Set(failed.map((f) => f.step))
    let holding = new Set([
      ...held.map((r) => str(comp(r, 'made').step)),
      ...failing,
    ])
    let reached = ids.filter((s) => made[s])
    let at = ids.filter((s) =>
      holding.has(s) ||
      made[s] && !next.get(s)!.some((n) => made[n] || failing.has(n))
    )
    let done = !!at.length && !held.length && !failed.length &&
      at.every((s) => !next.get(s)!.length)
    for (let s of reached) counts[s].made++
    if (!done) { for (let s of at) counts[s].at++ }
    let old = (byCase.get(eid) ?? []).map((r) => r.entity.eid)
      .filter((r) => stale.has(r))
    return { eid, item, made, outdated: old, at, held, failed, done }
  })
  return { stages, feeds: fed, cases, counts }
}
