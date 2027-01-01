// The step runner: a step is a rule stored as a row, and this is what runs it.
//
// For each binding of a step's match, its `write` is filled (./fill.ts) and
// written. When depends on the step:
//
// - `when: 'write'` runs in the `rules` phase of the write that made it match,
//   anchored to that batch, so what it writes commits with it or not at all.
//   What it writes joins the batch and the steps are asked again, so one step
//   can feed the next inside the same write.
// - `when: 'commit'` (the default) runs after that write commits, as a write
//   of its own signed by the same actor. The write that matched owes it, in its
//   own transaction: one `step_due` per binding, naming the step, the binding's
//   entities and the actor, which owes the `step_run` effect (@yaks/effects),
//   so the pool runs it with its retries and a crash or restart never drops
//   it. The run asks the match again anchored to those entities, so it acts on
//   the present, and deletes the `step_due` in the same write.
// - A step carrying `wake` or `watch` (@yaks/wake) runs when one fires: the
//   firing writes `fired` on the step, which owes `step_fire`, and the step's
//   match is asked of the whole graph.
//
// A step a workflow `contains` acts for a case: the case one of the matched
// entities was made for in that workflow, else a new one for the first matched
// entity, its eid derived from the workflow and that item. A firing is its own
// item: what a workflow's step writes when its wake fires is for a case of
// that firing, recorded as @yaks/wake's `occurrence{wake, at}`, so each
// firing starts a case of its own however alike its bindings are. It runs at most
// once per case for what its match bound (`bindingKey`: the entities, the
// variables and the brackets' members), so touching a row it read starts
// nothing, and changing a value it bound runs it again for that case. It
// stamps `made{case, step, binding}` on each row it creates. A bare
// step writes no case and no `made`. Ordinary runs create a binding's fresh
// rows once, under ids derived from the step, binding and alias.

import { after, each } from '@yaks/fp'
import {
  type Access,
  admit,
  type Binding,
  type Bundle,
  type Comp,
  dead,
  derivedEid,
  type Eid,
  type Graph,
  type Hook,
  hook,
  identityEid,
  type Match,
  match,
  mint,
  type Plugin,
  reads,
  type ReadTx,
  sha256,
  signed,
  writers,
} from '@yaks/graph'
import type { Actor } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { type And, and, eq, fields, list, present, whole } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import type { Handlers, Write } from '@yaks/effects'
import { OCCURRENCE, occurrenceOf } from '@yaks/wake'
import { fill, type Filled } from './fill.ts'
import { CASE } from './map.ts'

/** A step as the runner holds it: its row, read, with its match parsed and
 * the workflow containing it. */
export type Step = {
  eid: Eid
  match: string
  plan: Match
  write: Bundle[]
  when: 'write' | 'commit'
  /** it carries a `wake` or a `watch`, so it runs when that fires */
  fires: boolean
  workflow?: Eid
  /** who last changed what it does, whom it writes as (`step.author`) */
  by?: Eid
  /** the host vouches for it as its own code (`step.shipped`) */
  shipped: boolean
}

/** A step's author as they stand now: what they may read, and the store's
 * ordinary write door with them at it, which asks every floor of them. */
export type Acting = {
  read: (query: And) => Bundle[] | Promise<Bundle[]>
  write: (bundles: Bundle[]) => unknown
  /** an agent may have written the step's template, so none of its words pass
   * as the author's own */
  heard?: boolean
}

/** How a store holds a person's steps to that person. */
export type Authored = {
  /** the store has people with different rights: a step the host did not ship
   * runs only after commit, and only as its author */
  authored?: boolean
  /** a step's author as they stand now, or null where they hold no access */
  as?: (author: Eid) => Acting | null | Promise<Acting | null>
  /** whom a writer writes for, where that is not the writer: the person an
   * agent's session works for. Synchronous over a synchronous store. */
  author?: (
    actor: Actor,
    tx: ReadTx,
  ) => Eid | undefined | Promise<Eid | undefined>
}

/** How deep a chain of after-commit writes may run before it is taken for a
 * step whose output keeps matching it. */
export const DEPTH = 32
const GEN = '$step'
/** The component an owed after-commit run is, and the effects that run steps
 * after a commit and on a firing. */
export const DUE = 'step_due', RUN = 'step_run', FIRE = 'step_fire'

/** A binding of a step, and the firing it runs for where its wake fired: the
 * firing's occurrence is the item of its case. */
type Row = {
  step: Step
  binding: Binding
  firing?: Eid
  /** the store's words, for a step held to its author */
  vocab?: Vocab
  /** every word it says is `heard`, its template's own included */
  heard?: boolean
}

// What a session is told through: a line of a conversation, a comment or knock
// that becomes one, and a wake's brief.
let SPEAKS = ['entry', 'comment', 'knock', 'wake']

// What a person's step may write. Its template's own `$` requests would say
// who wrote a row or when, and `heard` is never its to say. Words its match
// brought into a conversation are whoever wrote them, so they are `heard` and
// never pass as its author's own, whichever bundle of the row holds them.
let relayed = (
  tx: ReadTx,
  v: Vocab,
  write: Bundle[],
  filled: Bundle[],
  fresh: Eid[],
  all = false,
): Bundle[] | Promise<Bundle[]> => {
  let out = filled.map((b) =>
    Object.fromEntries(
      Object.entries(b).filter(([k]) =>
        k != 'heard' && (k[0] != '$' || k == '$delete')
      ),
    ) as Bundle
  )
  let speaks = SPEAKS.filter((c) => v.comp(c))
  if (!v.comp('heard') || !speaks.length) return out
  let brought = new Set(
    out.filter((b, i) =>
      Object.keys(b).some((k) =>
        k != 'entity' && k != 'entry' && canon(b[k]) != canon(write[i][k])
      )
    ).map((b) => b.entity.eid),
  )
  let old = [...new Set(out.map((b) => b.entity.eid))].filter((e) =>
    !fresh.includes(e)
  )
  return after(old.length ? tx.get(old, speaks) : [], (rows) => {
    let says = (b: Bundle) => speaks.some((c) => b[c])
    let made = new Set(out.filter(says).map((b) => b.entity.eid))
    let lines = new Set([
      ...made,
      ...rows.filter(says).map((b) => b.entity.eid),
    ])
    let heard = (eid: Eid) =>
      lines.has(eid) && (all || brought.has(eid)) ||
      made.has(eid) && old.includes(eid)
    return out.map((b) =>
      !b.$delete && heard(b.entity.eid) ? { ...b, heard: {} } : b
    )
  })
}

let q = <T>(tx: ReadTx, query: string): Bundle[] | Promise<Bundle[]> =>
  tx.read(whole(query)) as Bundle[] | Promise<Bundle[]>

let parsed = new Map<string, Match>()
let plan = (text: string): Match => {
  let held = parsed.get(text)
  if (!held) parsed.set(text, held = match(text))
  return held
}

/** The steps a graph holds, each with the workflow that contains it. */
export let steps = (tx: ReadTx): Step[] | Promise<Step[]> => held(tx, '.step')

// A scheduled step is read when it fires, not while another write is
// committing. Exclude it before reading or translating its match.
let onWrite = (tx: ReadTx, v: Vocab) =>
  held(
    tx,
    '.step' + ['wake', 'watch'].filter((n) => v.comp(n))
      .map((n) => `&!${n}`).join(''),
  )

// A step from before authors were kept is its writer's, unless somebody else
// has written it since.
let authorOf = (b: Bundle): Eid | undefined => {
  let by = (comp: string) => (b[comp] as Comp | undefined)?.by as Eid
  let author = (b.step as Comp).author as Eid | undefined
  if (author) return author
  let made = by('created'), last = by('updated')
  return !last || last == made ? made : undefined
}

let held = (tx: ReadTx, query: string): Step[] | Promise<Step[]> =>
  after(q(tx, query), (rows) => {
    if (!rows.length) return []
    return after(q(tx, '.workflow'), (flows) =>
      after(
        each(flows, [] as Bundle[], (all, w) =>
          after(
            q(tx, `.contains, edge.from=${w.entity.eid}&?edge`),
            (edges) => [...all, ...edges],
          )),
        (edges) => {
          let within = new Map<Eid, Eid>()
          for (let e of edges) {
            let edge = e.edge as { from: Eid; to: Eid }
            within.set(edge.to, edge.from)
          }
          return rows.flatMap((b): Step[] => {
            let s = b.step as Comp
            if (typeof s.match != 'string') return []
            return [{
              eid: b.entity.eid,
              match: s.match,
              plan: plan(s.match),
              write: (s.write ?? []) as Bundle[],
              when: s.when == 'write' ? 'write' : 'commit',
              fires: !!(b.wake || b.watch),
              workflow: within.get(b.entity.eid),
              by: authorOf(b),
              shipped: s.shipped === true,
            }]
          })
        },
      ))
  })

// The case a binding of a workflow's step is for: the case of the firing it
// runs for, else the case one of its matched entities was made for in that
// workflow, else the one derived from the workflow and the first matched
// entity. `pending` is what this write already holds, so a case made a moment
// ago is found. `known` says the case row exists already.
type Case = { eid: Eid; item: Eid; known: boolean; deleted: boolean }
let caseOf = (
  tx: ReadTx,
  w: Eid,
  binding: Binding,
  pending: Bundle[],
  firing?: Eid,
): Case | Promise<Case> => {
  if (firing) {
    let eid = identityEid(CASE, [w, firing])
    return after(tx.get([eid], [CASE]), ([row]) => ({
      eid,
      item: firing,
      deleted: !!row && dead(row) ||
        pending.some((b) => b.entity.eid == eid && b.$delete),
      known: !!row?.[CASE] || pending.some((b) => b.entity.eid == eid),
    }))
  }
  let ids = binding.entities.filter((e): e is Eid => !!e)
  let held = (rows: Bundle[], eid: Eid) => [
    ...rows.filter((b) => b.entity.eid == eid),
    ...pending.filter((b) => b.entity.eid == eid),
  ]
  let comp = (rows: Bundle[], eid: Eid, name: string, prop: string) =>
    held(rows, eid).map((b) => (b[name] as Comp | undefined)?.[prop])
      .findLast((x) => x) as Eid | undefined
  return after(tx.get(ids, ['made']), (marks) => {
    let cases = ids.map((id) => comp(marks, id, 'made', 'case'))
      .filter((c): c is Eid => !!c)
    let item = ids[0]
    let derived = identityEid(CASE, [w, item])
    return after(tx.get([...cases, derived], [CASE]), (rows) => {
      let found = cases.find((c) => comp(rows, c, CASE, 'workflow') == w)
      let eid = found ?? derived
      return {
        eid,
        item,
        known: !!comp(rows, eid, CASE, 'workflow'),
        deleted: held(rows, eid).some((b) => dead(b) || b.$delete),
      }
    })
  })
}

// JSON with each object's keys in order, so equal values say the same.
let canon = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canon).join(',')}]`
    : v && typeof v == 'object'
    ? `{${
      Object.keys(v).sort().map((k) =>
        `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`
      ).join(',')
    }}`
    : JSON.stringify(v ?? null)

// A binding as canonical text: a bracket's members are a set, so they are
// put in order, whatever order the store read them in.
let said = ({ entities, vars, collections = [] }: Binding): string =>
  canon([
    entities,
    vars,
    collections.map((c) => c.members.map(said).sort()),
  ])

/** What a binding bound, as a short key: two bindings with the same
 * entities, variables and bracket members, in any order, have the same
 * key. */
export let bindingKey = (b: Binding): string => sha256(said(b)).slice(0, 32)

// One binding creates all of its fresh rows together. An existing identity,
// even a tombstone, means a repeat must leave that whole write alone.
let newRows = (tx: ReadTx, fresh: Eid[], pending: Bundle[]) =>
  fresh.some((eid) => pending.some((b) => b.entity.eid == eid))
    ? false
    : fresh.length
    ? after(tx.get(fresh, ['tombstone']), (rows) => !rows.length)
    : true

let wrote = (
  tx: ReadTx,
  row: Row,
  pending: Bundle[],
  again = false,
): Bundle[] | Promise<Bundle[]> => {
  let { step, binding, firing } = row
  let bk = bindingKey(binding)
  let { bundles, fresh } = fill(
    step.write,
    binding.vars,
    again
      ? mint
      : (alias) => derivedEid(canon(['step', step.eid, bk, alias, firing])),
  )
  return after(again || newRows(tx, fresh, pending), (create) => {
    if (!create) return []
    return after(
      row.vocab
        ? relayed(tx, row.vocab, step.write, bundles, fresh, row.heard)
        : bundles,
      (said) => {
        bundles = said
        if (!again && (step.when == 'commit' || step.fires)) {
          bundles = bundles.map((b) =>
            fresh.includes(b.entity.eid)
              ? {
                ...b,
                $was: { ...b.$was, entity: { ...b.$was?.entity, eid: null } },
              }
              : b
          )
        }
        return step.workflow
          ? forCase(tx, row, step.workflow, bk, pending, again, {
            bundles,
            fresh,
          })
          : bundles
      },
    )
  })
}

// The made marker also recognizes rows created before ids were derived.
let forCase = (
  tx: ReadTx,
  { step, binding, firing }: Row,
  w: Eid,
  bk: string,
  pending: Bundle[],
  again: boolean,
  { bundles, fresh }: Filled,
): Bundle[] | Promise<Bundle[]> =>
  after(caseOf(tx, w, binding, pending, firing), (kase) => {
    if (kase.deleted) return []
    let made = { case: kase.eid, step: step.eid, binding: bk }
    let mine = (b: Bundle) => {
      let m = b.made as Comp | undefined
      return m?.case == made.case && m?.step == made.step &&
        m?.binding == made.binding
    }
    let ran = again || !kase.known ? [] : q(
      tx,
      `.made.case=${kase.eid}, made.step=${step.eid}, made.binding=${bk}`,
    )
    return after(ran, (before) => {
      if (!again && (before.length || pending.some(mine))) return []
      let stamped = bundles.map((b) =>
        fresh.includes(b.entity.eid) ? { ...b, made } : b
      )
      return kase.known ? stamped : [
        { entity: { eid: kase.eid }, [CASE]: { workflow: w, for: kase.item } },
        ...stamped,
      ]
    })
  })

/** Where a step that cannot run is reported. */
export type Report = (error: unknown) => void

// A step that cannot be asked (its match names a word the store does not
// have) is told once to `report`, and runs nowhere: it never refuses a write,
// the write that fixes it included. That write is not told of it: the steps
// are read as stored, so a write rewriting or deleting a step's row would
// otherwise report the very match it replaces.
type Tell = (s: Step, e: unknown) => void
let unasked = (s: Step, e: unknown): Error =>
  new Error(
    `step ${s.eid} cannot run: ${e instanceof Error ? e.message : e}`,
    { cause: e },
  )
let told = new Set<string>()
let teller = (report: Report, batch: Bundle[]): Tell => {
  let fixing = new Set(
    batch.filter((b) => 'step' in b || b.$delete).map((b) => b.entity.eid),
  )
  return (s, e) => {
    let said = `${s.eid} ${s.match}`
    if (fixing.has(s.eid) || told.has(said)) return
    told.add(said)
    report(unasked(s, e))
  }
}

// A step run after the write has no write to refuse, so one that cannot be
// asked fails its run: told as matching nothing, it would end as done.
let failing: Tell = (s, e) => {
  throw unasked(s, e)
}

// `f`, or what `fail` makes of its error, thrown or rejected.
let attempt = <T>(
  f: () => T | Promise<T>,
  fail: (e: unknown) => T | Promise<T>,
): T | Promise<T> => {
  try {
    let r = f()
    return r instanceof Promise ? r.catch(fail) as Promise<T> : r
  } catch (e) {
    return fail(e)
  }
}

// A match widened by one of its brackets: the bracket's patterns joined to
// the outer ones, so a member the batch touches anchors it. Its bindings'
// first entities are the outer match's.
let widened = (plan: Match): Match[] =>
  plan.collections.filter((c) => !c.none && !c.empty).map((c) => ({
    patterns: [...plan.patterns, ...c.patterns],
    collections: c.collections,
    vars: [...new Set([...plan.vars, ...c.vars])],
  }))

// Every binding of these steps, anchored to `batch` (or asked of the whole
// graph when it is empty), as rows in the steps' order. A row a step's
// bracket reads anchors it too: the outer entities of each binding a member
// in the batch makes are added to the anchor, so a step that waits for every
// line to be voiced runs when the last one is.
let bound = (
  tx: ReadTx,
  vocab: Vocab,
  steps: Step[],
  batch: Bundle[],
  tell?: Tell,
): Row[] | Promise<Row[]> => {
  let list = steps
  if (!list.length || !tx.bindings) return []
  let bindings = tx.bindings.bind(tx)
  // Every step's plan asked at once; when that fails, each alone, and those
  // that fail alone answer nothing.
  let ask = (
    plans: Match[],
    owners: Step[],
    batch: Bundle[],
    covers: string[],
  ): Binding[][] | Promise<Binding[][]> =>
    attempt(
      () => bindings(plans, batch, covers),
      () =>
        each(
          plans.map((p, i) => [p, i] as const),
          [] as Binding[][],
          (out, [p, i]) =>
            after(
              attempt(() => bindings([p], batch, covers), (e) => {
                tell?.(owners[i], e)
                return [[]]
              }),
              (one) => [...out, one[0] ?? []],
            ),
        ),
    )
  let plans = list.map((s) => s.plan)
  let covers = [...new Set(plans.flatMap((p) => reads(p, vocab)))]
  let wide = batch.length
    ? list.flatMap((s) => widened(s.plan).map((plan) => ({ s, plan })))
    : []
  let anchor = (bindings: Binding[][]) => {
    let held = new Set(batch.map((b) => b.entity.eid))
    let more = new Set<Eid>()
    wide.forEach(({ s }, i) => {
      let outer = s.plan.patterns.length
      for (let b of bindings[i] ?? []) {
        for (let e of b.entities.slice(0, outer)) {
          if (e && !held.has(e)) more.add(e)
        }
      }
    })
    return [...more].map((eid) => ({ entity: { eid } }))
  }
  return after(
    wide.length
      ? ask(wide.map((w) => w.plan), wide.map((w) => w.s), batch, covers)
      : [],
    (members) => {
      let extra = anchor(members)
      return after(
        ask(plans, list, [...batch, ...extra], covers),
        (found) =>
          list.flatMap((step, i) =>
            (found[i] ?? []).map((binding) => ({ step, binding }))
          ),
      )
    },
  )
}

let key = ({ step, binding }: Row) =>
  `${step.eid}(${binding.entities.join(',')})`

// What a set of rows writes, each seeing what the ones before it wrote.
let writing = (
  tx: ReadTx,
  rows: Row[],
  pending: Bundle[],
  again = false,
): Bundle[] | Promise<Bundle[]> =>
  after(
    each(rows, [] as Bundle[], (out, row) =>
      after(
        wrote(tx, row, [...pending, ...out], again),
        (b) => [...out, ...b],
      )),
    (out) => out,
  )

let depthOf = (bundles: Bundle[]): number =>
  Number(bundles.find((b) => b[GEN] != null)?.[GEN] ?? 0)

let actorOf = (bundles: Bundle[]): Actor | undefined =>
  bundles.find((b) => b.$actor)?.$actor as Actor | undefined

let looping = (list: Step[]) =>
  new Error(
    `steps wrote ${DEPTH} times in a chain after a commit: ` +
      list.map((s) => s.eid).join(', ') +
      ' — a step whose match does not exclude its own output',
  )

// What a set of rows writes, with `also`, applied through the effect's
// `write` as one write signed by `who`, `depth` after-commit step writes deep.
// `beside` joins it only where the rows wrote something.
let perform = (
  write: Write,
  tx: ReadTx,
  rows: Row[],
  who: Actor | undefined,
  depth: number,
  also: Bundle[] = [],
  beside: Bundle[] = [],
): unknown =>
  after(writing(tx, rows, []), (made) => {
    let mark = (b: Bundle) => ({ ...b, [GEN]: depth })
    let wrote = made.length ? [...made, ...beside] : made
    // The owed run is removed in this write. Its removal can carry the
    // depth for the whole batch while unchanged output patches stay idle.
    let out = also.length ? [...wrote, ...also.map(mark)] : wrote.map(mark)
    if (!out.length) return null
    return write(who ? signed(out, who) : out)
  })

// The runs this batch owes its `commit` steps: a `step_due` for each binding
// anchored to it.
let owed = (
  tx: ReadTx,
  v: Vocab,
  list: Step[],
  batch: Bundle[],
  tell?: Tell,
): Bundle[] | Promise<Bundle[]> =>
  after(bound(tx, v, list, batch, tell), (rows) => {
    if (!rows.length) return batch
    let depth = depthOf(batch)
    if (depth >= DEPTH) throw looping(rows.map((r) => r.step))
    let actor = actorOf(batch)
    return [
      ...batch,
      ...rows.map(({ step, binding }): Bundle => ({
        entity: { eid: mint() },
        [DUE]: {
          step: step.eid,
          binding: binding.entities.map((e) => e ?? ''),
          ...actor?.by ? { by: actor.by } : {},
          ...actor?.via ? { via: actor.via } : {},
          depth,
        },
      })),
    ]
  })

/** The `rules` hook: the `write` steps, run over the batch until they write
 * nothing more (each binding once in a write), then the runs the `commit`
 * steps are owed. A batch only checked (`admission`, such as a peer's relayed
 * value) is never kept, so no step acts on it, and it reads nothing. */
let inWrite =
  (report?: Report, authored = false): Hook => (bundles, tx, _err, context) => {
    let v = (context?.graph as Graph | undefined)?.vocab
    if (!bundles.length || !v || !tx.bindings || context?.admission) {
      return bundles
    }
    return after(onWrite(tx, v), (all) => {
      // A person's step never joins another's write: a bad output would refuse it.
      let joins = (s: Step) => s.when == 'write' && (s.shipped || !authored)
      let list = all.filter(joins)
      let commit = all.filter((s) => !joins(s))
      if (!list.length && !commit.length) return bundles
      let tell = report && teller(report, bundles)
      let ran = new Set<string>()
      let round = (batch: Bundle[]): Bundle[] | Promise<Bundle[]> =>
        after(bound(tx, v, list, batch, tell), (rows) => {
          let next = rows.filter((r) => !ran.has(key(r)))
          for (let r of next) ran.add(key(r))
          if (!next.length) return batch
          return after(writing(tx, next, batch), (out) => {
            if (!out.length) return batch
            return round([...batch, ...admit(out, v)])
          })
        })
      return after(
        list.length ? round(bundles) : bundles,
        (batch) => commit.length ? owed(tx, v, commit, batch, tell) : batch,
      )
    })
  }

// What a step does and when it does it. Who last changed any of it is the
// step's author.
let DOES: Record<string, string[] | undefined> = {
  step: ['match', 'write', 'when'],
  wake: undefined,
  watch: undefined,
}

let moved = (b: Bundle, was: Bundle | undefined, comp: string): boolean => {
  if (!(comp in b)) return false
  let patch = b[comp] as Comp | null, held = was?.[comp] as Comp | undefined
  if (!patch || !held) return !!patch != !!held
  return (DOES[comp] ?? Object.keys(patch)).some((k) =>
    k in patch && canon(patch[k]) != canon(held[k])
  )
}

/** The `precondition` hook that keeps `step.author`: read from the batch as
 * its caller sent it, so what a declared rule adds to it names nobody. A
 * person's change also ends the host's word for the step (`shipped`). The
 * host's own unsigned write, such as a wake's next instant, changes neither,
 * and it alone may say either: a tool's answer is trusted too, and is signed
 * by whoever called the tool. */
let authoring = (
  speaks: NonNullable<Authored['author']> = (actor) => actor.by,
): Hook =>
  hook(
    Object.keys(DOES),
    (bundles, tx, _err, context) => {
      let v = (context?.graph as Graph | undefined)?.vocab
      if (
        !v?.prop('step', 'author') || context?.admission ||
        context?.stamp === false
      ) return bundles
      let comps = Object.keys(DOES).filter((c) => v.comp(c))
      let writer = writers(bundles)
      let says = (b: Bundle) =>
        ['author', 'shipped'].some((k) => k in (b.step as Comp | null ?? {}))
      let touched = bundles.filter((b) =>
        !dead(b) && comps.some((c) => c in b) &&
        !(!writer(b.entity.eid).by && says(b))
      )
      if (!touched.length) return bundles
      if (touched.some(says)) {
        throw new Refused("only the host says a step's author or ships one")
      }
      return after(
        tx.get([...new Set(touched.map((b) => b.entity.eid))], comps),
        (rows) => {
          let held = new Map(rows.map((r) => [r.entity.eid, r]))
          let steps = new Set([
            ...rows.filter((r) => r.step).map((r) => r.entity.eid),
            ...touched.filter((b) => b.step).map((b) => b.entity.eid),
          ])
          let owed: Bundle[] = []
          let said = new Set<Eid>()
          for (let b of touched) {
            let { eid } = b.entity, was = held.get(eid), { by } = writer(eid)
            if (
              said.has(eid) || !steps.has(eid) || b.step === null ||
              context?.trusted && !by ||
              !comps.some((c) => moved(b, was, c))
            ) continue
            said.add(eid)
            owed.push(b)
          }
          if (!owed.length) return bundles
          return after(
            each(owed, new Map<Bundle, Comp>(), (out, b) => {
              let { eid } = b.entity
              let prior = held.get(eid)?.step as Comp | undefined
              return after(speaks(writer(eid), tx), (by) =>
                out.set(b, {
                  ...by || prior?.author ? { author: by ?? null } : {},
                  ...prior?.shipped ? { shipped: null } : {},
                }))
            }),
            (changed) =>
              bundles.map((b) =>
                changed.has(b)
                  ? { ...b, step: { ...b.step as Comp, ...changed.get(b) } }
                  : b
              ),
          )
        },
      )
    },
  )

/** The workflow plugin: runs the graph's steps in each write, and owes the
 * runs of those that run after it commits. A step that cannot run is told
 * to `report`. */
export let workflows = (
  report: Report = console.error,
  { authored, author }: Pick<Authored, 'authored' | 'author'> = {},
): Plugin => ({
  name: 'workflow',
  requests: [GEN],
  // A check keeps nothing, and the steps leave it alone (`inWrite`), so it
  // needs no dry run of its own.
  admission: () => true,
  hooks: { precondition: authoring(author), rules: inWrite(report, authored) },
})

// What a match read for a binding, pattern by pattern, its brackets included:
// each pattern's entity under a key its own pattern alone has.
type Asked = { key: string; pattern: Match['patterns'][number]; eid: Eid }
let askedOf = (m: Match, b: Binding, at = ''): Asked[] => [
  ...m.patterns.flatMap((pattern, i) => {
    let eid = b.entities[i]
    return eid ? [{ key: `${at}${i}`, pattern, eid }] : []
  }),
  ...m.collections.flatMap((c, i) =>
    (b.collections?.[i]?.members ?? []).flatMap((member) =>
      askedOf(c, member, `${at}${i}/`)
    )
  ),
]

// The rows whose every pattern still holds as one person reads the store. Each
// pattern is asked again in their sight, so a row they may not read counts for
// nothing, whether it is matched itself or only reached through a reference,
// and so does a property hidden from them that a variable took.
let visible = async (read: Acting['read'], rows: Row[]): Promise<Row[]> => {
  let asks = new Map(rows.map((r) => [r, askedOf(r.step.plan, r.binding)]))
  let by = new Map<string, { pattern: Asked['pattern']; eids: Set<Eid> }>()
  for (let { key, pattern, eid } of [...asks.values()].flat()) {
    let one = by.get(key)
    if (!one) by.set(key, one = { pattern, eids: new Set() })
    one.eids.add(eid)
  }
  let seen = new Map<string, Set<Eid>>()
  for (let [key, { pattern, eids }] of by) {
    let found = await read(and(
      eq('entity.eid', list(...eids)),
      ...pattern.filter.clauses,
      ...pattern.binds.map((b) => present(b.path.join('.'))),
      fields('entity.eid'),
    ))
    seen.set(key, new Set(found.map((b) => b.entity.eid)))
  }
  return rows.filter((r) =>
    asks.get(r)!.every(({ key, eid }) => seen.get(key)!.has(eid))
  )
}

// The patches that change something. What repeats a stored value would
// otherwise carry the depth and set off the steps that match it again.
let changing = (tx: ReadTx, bundles: Bundle[]) =>
  after(
    bundles.length
      ? tx.get([...new Set(bundles.map((b) => b.entity.eid))])
      : [],
    (rows) => {
      let held = new Map(rows.map((r) => [r.entity.eid, r]))
      return bundles.filter((b) => {
        let was = held.get(b.entity.eid)
        return !was || b.$delete ||
          Object.entries(b).some(([k, patch]) => {
            if (k == 'entity' || k[0] == '$') return false
            let comp = was[k] as Comp | undefined
            if (!patch || !comp) return !!patch != !!comp
            return Object.entries(patch as Comp).some(([p, v]) =>
              canon(v) != canon(comp[p])
            )
          })
      })
    },
  )

// What a person's step writes, as that person: the bindings they may read now, through the door that asks their floors. Somebody with no
// access writes nothing, and the run fails saying so. Its output and the end of
// its owed run are two writes: one repeated between them finds its rows made.
let authoredWrite = async (
  tx: ReadTx,
  vocab: Vocab,
  step: Step,
  rows: Row[],
  as: Authored['as'],
  depth: number,
  beside: Bundle[] = [],
): Promise<void> => {
  if (!rows.length) return
  let who = step.by && as ? await as(step.by) : null
  if (!who) {
    throw new Refused(
      `step ${step.eid} writes nothing: its author holds no access here`,
    )
  }
  let shown = await visible(who.read, rows)
  let made = await writing(
    tx,
    shown.map((r) => ({ ...r, vocab, heard: who.heard })),
    [],
  )
  let out = await changing(tx, made.length ? [...made, ...beside] : made)
  if (out.length) await who.write(out.map((b) => ({ ...b, [GEN]: depth })))
}

/**
 * The code of `step_run` and `step_fire`, asking matches in `vocab`.
 *
 * Each writes through the `write` its effect is handed, as every effect does
 * (@yaks/effects `Write`): the host's own door, so a write signed as nobody is
 * the host's automation, as a rule's is, rather than a signed-out visitor's.
 *
 * `step_run` runs one owed binding: the step's match asked again anchored to
 * the entities the binding named, the rows that still bind them written,
 * signed as the write that matched (unsigned when nobody signed it), with its
 * `step_due` deleted in the same write, so a run repeated after a crash finds
 * nothing owed. `step_fire` runs a step whose wake or watch fired, its match
 * asked of the whole graph, written as the step's author. A workflow's step
 * writes for that firing's case, with the firing's `occurrence{wake, at}`
 * where the vocabulary has the word, and only when a binding wrote something.
 * A step deleted or changed since does what it now says.
 *
 * In an `authored` store, a step the host did not ship is held to its author
 * (`as`): it acts on what they may read and writes what they may write, at the
 * access they hold when it runs.
 */
export let handlers = (
  vocab: Vocab,
  { authored, as }: Authored = {},
): Handlers => ({
  [RUN]: (e, tx, write) => {
    // Run already, or its step deleted with it: nothing is owed.
    if (!e.comp) return null
    let due = e.comp
    let binding = (due.binding ?? []) as string[]
    let done = [{ entity: { eid: e.entity.eid }, $delete: true }]
    let who = due.by
      ? { by: due.by as Eid, ...due.via ? { via: due.via as Eid } : {} }
      : undefined
    let depth = Number(due.depth ?? 0) + 1
    return after(steps(tx), (all) => {
      let s = all.find((x) => x.eid == due.step)
      let anchor = binding.filter((x) => x).map((eid) => ({ entity: { eid } }))
      let same = (r: Row) =>
        r.binding.entities.every((x, i) => (x ?? '') == (binding[i] ?? ''))
      return after(
        s ? bound(tx, vocab, [s], anchor, failing) : [],
        async (rows) => {
          let mine = rows.filter(same)
          if (!s || s.shipped || !authored && !as) {
            return await perform(write, tx, mine, who, depth, done)
          }
          await authoredWrite(tx, vocab, s, mine, as, depth)
          return await write(done)
        },
      )
    })
  },
  [FIRE]: (e, tx, write) =>
    after(steps(tx), (all) => {
      let s = all.find((x) => x.eid == e.entity.eid)
      if (!s?.fires) return null
      let step = s
      let who = step.by ? { by: step.by } : undefined
      let at = after(
        tx.get([step.eid], ['fired']),
        ([row]) => (row?.fired as Comp | undefined)?.at,
      )
      return after(at, (at) =>
        after(bound(tx, vocab, [step], [], failing), (rows) => {
          let own = (authored || as) && !step.shipped
          if (typeof at != 'string') {
            return own
              ? authoredWrite(tx, vocab, step, rows, as, 1)
              : perform(write, tx, rows, who, 1)
          }
          let firing = occurrenceOf(step.eid, at)
          let occurrence = step.workflow && vocab.comp(OCCURRENCE)
            ? [{
              entity: { eid: firing },
              [OCCURRENCE]: { wake: step.eid, at },
            }]
            : []
          let fired = rows.map((r) => ({ ...r, firing }))
          if (own) {
            return authoredWrite(tx, vocab, step, fired, as, 1, occurrence)
          }
          return perform(
            write,
            tx,
            fired,
            who,
            1,
            [],
            occurrence,
          )
        }))
    }),
})

/**
 * What a step writes when run again for the cases chosen, whatever it made for
 * them before: its match asked of the whole graph, the bindings kept whose
 * case is one of `cases`, and only the one keyed `binding` (`made.binding`)
 * where given. A case a firing opened is rerun as that firing's.
 * With `read`, one person's sight of the store, only what they may read is
 * matched.
 */
export let remaking = (
  g: Pick<Access, 'vocab' | 'outside'>,
  step: Eid,
  cases: Eid[],
  binding?: string,
  read?: Acting['read'],
): Bundle[] | Promise<Bundle[]> => {
  let tx = g.outside
  return after(steps(tx), (all) => {
    let s = all.find((x) => x.eid == step)
    if (!s) throw new Refused(`no step ${step}`)
    let w = s.workflow
    if (!w) {
      throw new Refused(`step ${step} is in no workflow, so it has no cases`)
    }
    // The firings of this step that opened a chosen case, by that case.
    let fired = after(
      s.fires && g.vocab.comp(OCCURRENCE) ? tx.get(cases, [CASE]) : [],
      (rows) => {
        let items = new Map(
          rows.filter((b) => b[CASE]).map((b) => [
            (b[CASE] as Comp).for as Eid,
            b.entity.eid,
          ]),
        )
        return after(
          items.size ? tx.get([...items.keys()], [OCCURRENCE]) : [],
          (rows) =>
            new Map(
              rows.filter((b) =>
                (b[OCCURRENCE] as Comp | undefined)?.wake == step
              ).map((b) => [items.get(b.entity.eid)!, b.entity.eid]),
            ),
        )
      },
    )
    return after(
      fired,
      (fired) =>
        after(
          after(
            bound(tx, g.vocab, [s], [], failing),
            (rows) =>
              read
                ? visible(read, rows.map((r) => ({ ...r, vocab: g.vocab })))
                : rows,
          ),
          (rows) =>
            each(
              rows.filter((r) => !binding || bindingKey(r.binding) == binding)
                .flatMap((r): Row[] => [
                  r,
                  ...[...fired.values()].map((firing) => ({ ...r, firing })),
                ]),
              [] as Bundle[],
              (out, row) =>
                after(caseOf(tx, w, row.binding, out, row.firing), (kase) =>
                  cases.includes(kase.eid) && fired.get(kase.eid) == row.firing
                    ? after(wrote(tx, row, out, true), (b) => [...out, ...b])
                    : out),
            ),
        ),
    )
  })
}

/** Run a step again for the cases chosen ({@link remaking}), applied as one
 * write. Answers what applied. */
export let rerun = (
  g: Access,
  step: Eid,
  cases: Eid[],
  binding?: string,
): Bundle[] | Promise<Bundle[]> =>
  after(
    remaking(g, step, cases, binding),
    (out) => out.length ? g.apply(out) : [],
  )
