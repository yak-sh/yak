import { line } from '@yaks/query'
import { step, steps } from './steps.ts'
// A builder is a query-to-tool definition. Each outer binding has one stable
// build; its changing content asks the tool through a fresh recorded call.

import type { Binding, Bundle, Comp, Eid, ReadTx } from '@yaks/graph'
import { namedTool } from '@yaks/graph/call'
import { match, reads } from '@yaks/graph/declared'
import { token } from '@yaks/graph/sha256'
import { held, keyed } from '@yaks/key'
import type { Withholds } from '@yaks/model'
import type { Vocab } from '@yaks/vocab'
import { next } from '@yaks/wake'
import {
  BUILD_OF,
  buildOf,
  definitionKey,
  inputKey,
  key,
  matchOf,
  membersOf,
  OUTPUT_OF,
  outputOf,
  type Overrides,
} from './key.ts'
import { inputs, queried, sync } from './deps.ts'
import type { Wiring } from './answer.ts'
import { answered, type Code } from './code.ts'
import { toolEid, toolRow } from '@yaks/tools/result'

export let BUILDER = 'builder'
export let BUILD = 'build'
export let BUILT = 'built'

export type Options = {
  vocab: Vocab
  rest?: string
  now?: () => string
  eid?: () => Eid
  variant?: string
  template?: string
  using?: Comp
  sending?: Comp
  /** the sandbox image a shell job runs in, by its tag. A shell job's
   * definition names it, so a new image makes that job's builds outdated. */
  image?: string
  /** build only the bindings whose outer entities these name */
  only?: Eid[]
  /** build only the first n bindings */
  limit?: number
  rebuild?: boolean
  outdated?: boolean
  /** the outputs whoever asked may start no model for, kept on each call */
  withholds?: Withholds
  /** the code tools this process answers in place (./code.ts): a build whose
   * tool is one of these lands its outputs in the reconciliation that plans
   * it, and any other writes a call for a runner */
  tools?: Code[]
  /** hears what an in-place answer threw, but a refusal */
  report?: (err: unknown) => void
  /** writes the row of a tool this process registers (@yaks/tools runner
   * `ensure`), for a builder naming one nothing has called yet */
  stand?: (tool: Eid) => Promise<unknown>
}

export type Plan = {
  builder: Eid
  build: Eid
  match: string
  variant: string
  binding: Binding
  /** the outer entities of every binding this build answers for: more than
   * its own when `per` finds one value in several */
  holds: Eid[]
  per?: string[]
  key: string
  inputs: string
  definition: string
  to: Eid
  template: string
  using: Comp
  sending?: Comp
  wiring?: Wiring
  shell_job?: Comp
  withholds?: Withholds
}

export let clock = (): string => new Date().toISOString()
let mint = (): Eid => crypto.randomUUID()
let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined
let str = (c: Comp | undefined, prop: string): string =>
  c?.[prop] == null ? '' : String(c[prop])

export let due = (builder: Comp | undefined, at: string): boolean => {
  let floor = Date.parse(str(builder, 'floor'))
  return Number.isNaN(floor) || floor <= Date.parse(at)
}

// A build and an output keep the eid they were minted with, which says nothing
// about the builder that made them, and each is found again by a key
// (@yaks/key): a row at an id derived from what it is the build or output of,
// whose `key.of` names it (key.ts `BUILD_OF`, `OUTPUT_OF`). A new answer adds
// takes; replay finds the takes of that same call without replacing earlier
// answers.

/** The build a builder made for an outer tuple, or for the values its `per`
 * names, found by its key. */
export let buildFor = async (
  g: Pick<ReadTx, 'get'>,
  builder: Eid,
  entities: unknown[],
  variant = 'main',
): Promise<Eid | undefined> => {
  let value = buildOf(builder, JSON.stringify(entities), variant)
  return (await held(g, BUILD_OF, [value])).get(value)
}

/** One call's take in a slot; omitted call means the chosen take. */
export let outputFor = async (
  g: Pick<ReadTx, 'get' | 'read'>,
  build: Eid,
  slot = 'main',
  call?: Eid,
): Promise<Eid | undefined> => {
  if (!call) {
    return (await g.read(line`.built.build=${build}&.chosen&*`))
      .find((row) => (row.built as Comp).slot == slot)?.entity.eid
  }
  let value = outputOf(build, slot, call)
  return (await held(g, OUTPUT_OF, [value])).get(value)
}

// Whether a tool's stored row says what its code does.
let standing = (stored: Bundle | undefined, row: Bundle) =>
  ['name', 'description', 'revision'].every((p) =>
    (comp(stored, 'tool')?.[p] ?? null) == (comp(row, 'tool')?.[p] ?? null)
  )

export let current = (build: Comp, built: Comp, chosen: boolean): boolean =>
  chosen && !build.stale && built.call != null &&
  built.inputs != null && built.inputs == build.inputs

/** The entity a binding is built for: the first its outer tuple holds, which
 * `build.for` names so a query can reach it. A builder with no query has
 * none. */
export let subject = (binding: Binding): Eid | null =>
  binding.entities.find((eid) => eid != null) ?? null

export let ids = (binding: Binding): Eid[] => [
  ...binding.entities.filter((eid): eid is Eid => eid != null),
  ...(binding.collections ?? []).flatMap((group) =>
    membersOf(group).flatMap(ids)
  ),
]

// A shadow or this builder's own output is history, never a selected input.
// Nested collection members are removed individually; the outer binding
// remains a build even when its collection becomes empty.
let selectedRow = (rows: Map<Eid, Bundle>, builder: Eid, eid: Eid) => {
  let row = rows.get(eid)
  let built = comp(row, BUILT)
  let parent = built && rows.get(str(built, 'build'))
  return row && !row.tombstone && !row.builder_dep && eid != builder &&
    (!built || str(comp(parent, BUILD), 'variant') == 'main' &&
        str(comp(parent, BUILD), 'builder') != builder)
}
let prune = (
  binding: Binding,
  rows: Map<Eid, Bundle>,
  builder: Eid,
): Binding | undefined =>
  binding.entities.every((eid) =>
      eid == null || selectedRow(rows, builder, eid)
    )
    ? {
      ...binding,
      collections: binding.collections?.map((group) => ({
        ...group,
        members: group.members.flatMap((member) => {
          let kept = prune(member, rows, builder)
          return kept ? [kept] : []
        }),
      })),
    }
    : undefined

/** Read the complete binding tree and the content of every entity it names. */
export let selected = (
  tx: ReadTx,
  builder: Bundle,
  vocab: Vocab,
):
  | { binding: Binding; rows: Map<Eid, Bundle> }[]
  | Promise<{ binding: Binding; rows: Map<Eid, Bundle> }[]> =>
  steps(function* () {
    let query = str(comp(builder, BUILDER), 'query')
    if (!query) {
      return [{ binding: { entities: [], vars: {} }, rows: new Map() }]
    }
    if (!tx.bindings) {
      throw new Error('builder storage cannot evaluate bindings')
    }
    let plan = match(query)
    let [found] = yield* step(tx.bindings([plan], [], reads(plan, vocab)))
    let all = [...new Set(found.flatMap(ids))]
    let rows = new Map(
      (yield* step(tx.get(all))).map((b) => [b.entity.eid, b]),
    )
    let builds = [
      ...new Set(
        [...rows.values()].map((b) => str(comp(b, BUILT), 'build')).filter(
          Boolean,
        ),
      ),
    ]
    for (let b of (yield* step(tx.get(builds)))) rows.set(b.entity.eid, b)
    return found.flatMap((binding) => {
      let kept = prune(binding, rows, builder.entity.eid)
      return kept ? [{ binding: kept, rows }] : []
    })
  })

/** The bindings a partial run builds: those whose outer entities include one
 * `only` names. Every binding without it. */
export let narrow = <T extends { binding: Binding }>(
  chosen: T[],
  only?: Eid[],
): T[] =>
  only
    ? chosen.filter(({ binding }) =>
      binding.entities.some((eid) => eid != null && only.includes(eid))
    )
    : chosen

/** The bindings that are one build each. Without `per` that is every binding;
 * with it, the first to hold each distinct set of the values `per` names. */
export let distinct = <T extends { binding: Binding }>(
  chosen: T[],
  per?: string[] | null,
): (T & { match: string; holds: Eid[] })[] => {
  let found = new Map<string, T & { match: string; holds: Eid[] }>()
  for (let row of chosen) {
    let match = matchOf(row.binding, per)
    let outer = row.binding.entities.filter((eid): eid is Eid => eid != null)
    let first = found.get(match)
    if (first) first.holds.push(...outer)
    else found.set(match, { ...row, match, holds: outer })
  }
  return [...found.values()]
}

/** A tool call freezes one binding tree and the key it was selected under. */
export let start = (
  p: Plan,
  prior: Comp | undefined,
  eid: () => Eid = mint,
): Bundle[] => {
  let call = eid()
  return [
    {
      entity: { eid: p.build },
      failed: null,
      [BUILD]: {
        builder: p.builder,
        match: p.match,
        variant: p.variant,
        for: subject(p.binding),
        key: p.key,
        inputs: p.inputs,
        definition: p.definition,
        call,
        stale: false,
      },
      $was: {
        [BUILD]: {
          key: token(prior?.key),
          call: token(prior?.call),
          stale: token(prior?.stale),
        },
      },
    },
    {
      entity: { eid: call },
      call: {
        to: p.to,
        source: p.build,
        args: {
          binding: p.binding,
          key: p.key,
          inputs: p.inputs,
          definition: p.definition,
          template: p.template,
          using: p.using,
          sending: p.sending ?? {},
          ...p.per ? { per: p.per } : {},
          ...p.wiring ? { wiring: p.wiring } : {},
          ...p.shell_job ? { shell_job: p.shell_job } : {},
        },
      },
      ...p.withholds ? { withholds: p.withholds } : {},
    },
    keyed(BUILD_OF, p.build, buildOf(p.builder, p.match, p.variant)),
  ]
}

/** Bring every desired build current and mark vanished bindings stale. An
 * archived builder is put away: every door reconciles through here, so none
 * of them builds it until the mark is removed. A partial run (`only`,
 * `limit`) builds some bindings and leaves every other build as it is, never
 * stale, since a binding it skipped has not vanished. */
export let reconcile = (
  tx: ReadTx,
  builder: Bundle,
  o: Options,
  at: string = (o.now ?? clock)(),
  scheduled = true,
):
  | { plans: Plan[]; writes: Bundle[] }
  | Promise<{ plans: Plan[]; writes: Bundle[] }> =>
  steps(function* () {
    let definition = comp(builder, BUILDER)
    if (!definition || builder.archived) return { plans: [], writes: [] }
    let to = str(definition, 'to')
    let immediate = definition.immediate == true
    let ready = !scheduled || due(definition, at)
    let chosen = immediate || ready && to
      ? (yield* step(selected(tx, builder, o.vocab)))
      : undefined
    let dep = yield* step(sync(
      tx,
      builder.entity.eid,
      immediate
        ? [
          ...queried(str(definition, 'query'), o.vocab),
          ...inputs(chosen?.map((row) => row.binding) ?? []),
        ]
        : [],
    ))
    if (!ready || !to) return { plans: [], writes: dep }
    let [tool] = yield* step(tx.get([to]))
    let writes: Bundle[] = [...dep]
    // A tool answered in place needs no runner to write its row.
    let here = o.tools?.find((t) => toolEid(namedTool(t).name) == to)
    let row = here && toolRow(here)
    if (row && !standing(tool, row)) writes.push(tool = row)
    if (!tool?.tool) throw new Error(`builder tool ${to} is missing`)
    let variant = o.variant ?? 'main'
    chosen ??= yield* step(selected(tx, builder, o.vocab))
    let partial = o.only != null || o.limit != null
    let prior = partial ? [] : (yield* step(tx.read(
      line`.build.builder=${builder.entity.eid}&.build.variant=${variant}&*`,
    )))
    let left = new Map(prior.map((b) => [b.entity.eid, b]))
    // The build each outer tuple already has. A new one is written under an
    // alias beside its key, so a reconciliation racing this one to the same
    // tuple resolves onto the build that committed first (@yaks/key).
    let per = (definition.per as string[] | null)?.length
      ? definition.per as string[]
      : undefined
    let wanted = distinct(narrow(chosen, o.only), per).slice(0, o.limit)
    let values = wanted.map(({ match }) =>
      buildOf(builder.entity.eid, match, variant)
    )
    let owners = yield* step(held(tx, BUILD_OF, values))
    let have = new Map(
      (yield* step(tx.get([...new Set(owners.values())]))).map((
        b,
      ) => [b.entity.eid, b]),
    )
    let plans: Plan[] = []
    let latest = definitionKey(builder, tool, { image: o.image })
    if (definition.definition != latest) {
      writes.push({
        entity: builder.entity,
        builder: { definition: latest },
      })
    }
    for (let { binding, match, holds } of wanted) {
      // The alias names its builder: one write can wake several immediate
      // builders, whose writes resolve together (./change.ts).
      let build = owners.get(buildOf(builder.entity.eid, match, variant)) ??
        `$build:${builder.entity.eid}:${plans.length}`
      let using = { ...comp(builder, 'using'), ...o.using }
      let sending = { ...comp(builder, 'sending'), ...o.sending }
      let overrides: Overrides = {
        template: o.template,
        using,
        sending,
        image: o.image,
      }
      let p: Plan = {
        builder: builder.entity.eid,
        build,
        match,
        variant,
        binding,
        holds,
        per,
        inputs: inputKey(binding, per),
        definition: definitionKey(builder, tool, overrides),
        key: key(builder, tool, binding, overrides),
        to,
        template: o.template ?? str(comp(builder, 'content'), 'body'),
        using,
        sending,
        wiring: definition.wiring as Wiring | undefined,
        shell_job: comp(builder, 'shell_job'),
        withholds: o.withholds,
      }
      plans.push(p)
      let before = comp(have.get(build), BUILD)
      left.delete(build)
      // Adopt the fingerprint of the binding the existing call received.
      // Changing the hash format must not spend again on unchanged work.
      let fingerprint = before?.inputs
      let keptKey = before?.key
      if (
        before?.call &&
        (keptKey == null || !String(fingerprint).startsWith('binding:'))
      ) {
        let [call] = yield* step(tx.get([str(before, 'call')]))
        let args = comp(call, 'call')?.args as
          | { binding?: Binding; key?: string; per?: string[] }
          | undefined
        let frozen = args?.binding
        fingerprint = frozen ? inputKey(frozen, args?.per) : p.inputs
        keptKey ??= args?.key
        writes.push({
          entity: { eid: build },
          [BUILD]: { inputs: fingerprint, ...keptKey ? { key: keptKey } : {} },
          $was: {
            [BUILD]: { inputs: token(before.inputs), key: token(before.key) },
          },
        })
      }
      let same = keptKey != null && fingerprint == p.inputs
      if (same) p.key = String(keptKey)
      if (same && before?.stale) {
        writes.push({
          entity: { eid: build },
          [BUILD]: { stale: false },
          $was: { [BUILD]: { stale: token(true) } },
        })
      }
      let redo = o.rebuild || o.outdated && before?.definition != p.definition
      if (!same || redo) {
        // Every attempt gets a distinct key, even when nothing changed.
        p.key = key(builder, tool, binding, overrides, (o.eid ?? mint)())
        if (!here) {
          writes.push(...start(p, before, o.eid))
          continue
        }
        // Answered here, a new build takes its id now, since its takes' keys
        // name it, and its key says no build held the tuple when it was
        // read: a reconciliation that made it first wins, and this one is
        // stale.
        let fresh = p.build.startsWith('$')
        if (fresh) p.build = (o.eid ?? mint)()
        let started = start(p, before, o.eid)
        if (fresh) started[2].$was = { key: { of: null } }
        writes.push(
          ...yield* step(answered(tx, started, here, o.vocab, o.report)),
        )
      }
    }
    for (let old of partial ? [] : left.values()) {
      let b = comp(old, BUILD)
      if (b?.stale) continue
      writes.push({
        entity: old.entity,
        [BUILD]: { stale: true },
        $was: { [BUILD]: { stale: token(b?.stale) } },
      })
    }
    let floor = o.rest && writes.some((b) => b.call)
      ? next(o.rest, Date.parse(at))
      : null
    if (floor) {
      writes.push({
        entity: builder.entity,
        [BUILDER]: { floor },
      })
    }
    return { plans, writes }
  })
