// Provenance: who wrote this, and when. Two paired components — `created` is
// set once, when the entity is created; `updated` records the last edit, and
// is absent until the first edit after creation. Both are server-owned: a
// caller may not write them, and this phase is their only writer.
//
// A mark records an event: `completed`, `archived`, `notified`. A client
// writes the component empty and the server fills in `{at, by, via}`. Marks
// carry their own provenance and do not count as edits to the entity. There
// is no list of marks here either; any component whose vocabulary declares that
// trio server-owned is a mark, and gets filled in.
//
// The actor travels in the batch, as the `$actor` key. That is deliberate:
// whatever received the write — an HTTP handler that authenticated a session, a
// CLI that knows who is at the keyboard, a test that states it outright — is
// the only thing that can know who is writing, and it is that code's job to
// trust or replace what a client claimed. `apply()` stamps whatever reaches it.
//
// It travels on each bundle, because one batch can carry more than one
// writer's work and still have to land whole: a session a person begins holds
// the person's words beside the instructions the harness put in front of the
// model. Each entity is stamped with the writer its own bundle names, and an
// entity whose bundles name none — a caller's unsigned patch, or one a phase
// added — with the batch's writer, the first one it names (`writers`).
//
// The properties come from the vocabulary, not from this file: a graph whose
// `created` declares only `at` gets only `at`, and a graph with no `created`
// component at all is not stamped. Nothing here assumes a particular shape.

import type { Vocab } from '@yaks/vocab'
import type { Actor, Bundle, Comp, Eid } from './bundle.ts'
import { comps, gives } from './bundle.ts'
import type { State } from './state.ts'
import type { Bound, Patch, Rule } from './rules.ts'

/** What the graph keeps about a row's writes rather than a part of the row:
 * its stamps, and `authorship`, the writers of the values it still holds
 * (@yaks/provenance). A row holding nothing else holds nothing of its own. */
export let PROVENANCE: readonly string[] = ['created', 'updated', 'authorship']

/**
 * Sign a whole batch as one actor's. Whatever `$actor` the bundles already
 * carried is removed: who is writing is decided by the code that received the
 * request, never by the client — @yaks/api's `/apply` handler, or @yaks/tools'
 * runner applying what a tool returned.
 *
 * An actor is a pair, because a write has two answers to "whose is this": the
 * identity it acts for (`by`) and the instrument it came through (`via`) — a
 * session, a run, a connector. A caller that knows only one passes only one.
 *
 * ```ts
 * signed([{ entity: { eid: 'b1' } }], { by: 'm1' })
 * // [{ entity: { eid: 'b1' }, $actor: { by: 'm1' } }]
 * ```
 */
export let signed = (bundles: Bundle[], who: Actor | null): Bundle[] =>
  bundles.map((b) => {
    let out: Bundle = { ...b }
    delete out.$actor
    if (who && (who.by || who.via)) out.$actor = stated(who)
    return out
  })

/** The halves of an actor it names: one it does not know (`via: undefined`,
 * where a door could name no instrument) is left off, as if never given. */
/// stated({ by: 'm1', via: undefined }) -> { by: 'm1' }
/// stated({ by: 'm1', via: 's1' }) -> { by: 'm1', via: 's1' }
export let stated = (who: Actor): Actor =>
  Object.fromEntries(Object.entries(who).filter(([, id]) => id)) as Actor

/** The batch's writer: the first `$actor` in it. It writes whatever entity
 * names no writer of its own (`writers`). */
export let actorOf = (bundles: Bundle[]): Actor =>
  bundles.find((b) => b.$actor)?.$actor ?? {}

/**
 * Who writes each entity a batch names: the `$actor` the first of its bundles
 * to name one says, and otherwise the batch's writer.
 *
 * ```ts
 * import { writers } from '@yaks/graph'
 * import { assertEquals } from '@std/assert'
 *
 * let writer = writers([
 *   { entity: { eid: 's' }, $actor: { by: 'ada', via: 's' } },
 *   { entity: { eid: 'e1' }, $actor: { via: 's' } },
 *   { entity: { eid: 'e2' } },
 * ])
 * assertEquals(writer('e1'), { via: 's' })
 * assertEquals(writer('e2'), { by: 'ada', via: 's' })
 * ```
 */
export let writers = (bundles: Bundle[]): (eid: Eid) => Actor => {
  let named = new Map<Eid, Actor>()
  let actor: Actor | undefined
  for (let b of bundles) {
    if (!b.$actor) continue
    actor ??= b.$actor
    if (!named.has(b.entity.eid)) named.set(b.entity.eid, b.$actor)
  }
  return (eid) => named.get(eid) ?? actor ?? {}
}

// The writer a rule stamps an entity with: the one its own bundles named
// (rules.ts `fire` keeps it on the entity it hands a rule), else the batch's.
let writer = (b: Bound): Actor => b.$actor ?? b.Actor

// The moment a rule stamps an entity with: the one its own bundles named
// (`$at`, a trusted batch landing many moments' work), else the batch's.
let moment = (b: Bound): string => b.$at ?? b.Now.at

// The stamp for one entity, narrowed to the properties this vocabulary declares
// on that component — `at`, and whichever of `by`/`via` the entity's writer
// supplied. An empty result means there is nothing to write.
type Attribution = { by?: string | null; via?: string | null }

let mark = (
  vocab: Vocab,
  comp: string,
  now: string,
  actor: Actor,
  overrides?: Attribution,
  held?: Comp,
): Comp | undefined => {
  let info = vocab.comp(comp)
  if (!info) return undefined
  let has = vocab.props(comp)
  // A property something else already filled is left as it was found: a hook
  // that set the mark's author (@yaks/kernel keeps a completion's author across
  // edits) and a graph whose policy supplied the writer both run before this.
  let said = (prop: string) => held?.[prop] != null
  let out: Comp = {}
  if (has.includes('at') && !said('at')) {
    out.at = vocab.prop(comp, 'at')?.scalar == 'number' ? Date.parse(now) : now
  }
  for (let prop of ['by', 'via'] as const) {
    if (!has.includes(prop) || said(prop)) continue
    if (overrides && prop in overrides) out[prop] = overrides[prop]
    else if (actor[prop]) out[prop] = actor[prop]
  }
  return Object.keys(out).length ? out : undefined
}

/** An application's policy may classify a written entity and supply its
 * per-entity attribution. The generic rules still decide which properties exist
 * and what the timestamp is. Returning null writes no provenance at all — for
 * a write that turned out to change nothing, say. */
export type StampPolicy = (bundle: Bound) =>
  | ({
    kind: 'created' | 'updated'
  } & Attribution)
  | null

/** The default provenance: two rules evaluated against one frozen state. A
 * newly created entity gets `created`, a later content edit gets `updated`. `#Now`,
 * `#Actor` and `#Vocab` are rule resources; no application vocabulary is
 * assumed. */
export let stamps: Rule[] = [
  {
    name: 'created',
    phase: 'stamp',
    match: '.entity, +!created, *created, #Vocab, #Actor, #Now',
    run: (b) => wear('created', b.Vocab, moment(b), writer(b)),
  },
  {
    name: 'updated',
    phase: 'stamp',
    match: '.entity, .created, #Edits, #Vocab, #Actor, #Now',
    run: (b) => {
      if (!b.Edits.has(b.entity.eid)) return
      let actor = writer(b), prior = b.updated as Comp | undefined
      // A stamp describes this write, not a mix of this and the last one.
      return wear('updated', b.Vocab, moment(b), actor, {
        ...prior?.by && !actor.by ? { by: null } : {},
        ...prior?.via && !actor.via ? { via: null } : {},
      })
    },
  },
]

// Each policy's rule, made once: a rule is parsed once and compiled once for
// each vocabulary while it is the same object (./rules.ts), so the graphs
// built with one policy, or with none, share what their stamps compiled to.
let policed = new WeakMap<StampPolicy, Rule[]>()

/** The provenance rules: the default {@link stamps}, a policy's rule, or none
 * when provenance belongs to another graph. Mark rules remain independent. */
export let provenance = (policy?: StampPolicy | false): Rule[] => {
  if (policy === false) return []
  if (!policy) return stamps
  let made = policed.get(policy)
  if (!made) {
    policed.set(
      policy,
      made = [{
        name: 'provenance',
        phase: 'stamp',
        // The policy chooses which component to write; the match can carry no
        // unconditional `+`, because a policy that writes no provenance must
        // write nothing at all.
        match: '.entity, #Vocab, #Actor, #Now',
        run: (b: Bound) => {
          let choice = policy(b)
          if (!choice) return
          return wear(choice.kind, b.Vocab, moment(b), writer(b), choice)
        },
      }],
    )
  }
  return made
}

/** Whether a component is a mark: one a client writes empty and the server
 * fills in — `completed`, `archived`, `notified` — recognized by its declared
 * properties (@yaks/vocab `CompInfo.mark`), so a new one is picked up with no
 * edit here. `created` and `updated` declare the same properties but fire when
 * the entity is created or written rather than when the component itself is
 * written, so they keep their own rules and are excluded by name. */
export let marked = (vocab: Vocab, comp: string): boolean =>
  comp != 'created' && comp != 'updated' && !!vocab.comp(comp)?.mark

/** Entities whose patches change content. Marks carry their own provenance;
 * adding or removing one leaves the entity's last edit alone. Inspect the
 * patches, since the frozen view also contains unchanged content. */
export let editing = (bundles: Bundle[], vocab: Vocab): Set<Eid> =>
  new Set(
    bundles.filter((b) =>
      comps(b).some(([c]) => !PROVENANCE.includes(c) && !marked(vocab, c))
    ).map((b) => b.entity.eid),
  )

/**
 * One rule per mark: its `{at, by, via}` are filled the first time the mark is
 * written.
 *
 * A mark is recorded once — the rule's condition is that its own `at` is
 * empty, so a later patch of the same component leaves the original values
 * alone, and archiving something again does not rewrite who archived it first.
 * That is the whole difference from `updated`, which is meant to change.
 *
 * The rules are derived from the vocabulary, not from a list of component
 * names: a graph that declares those three properties server-owned gets the
 * rule, and one that does not gets no rule at all.
 */
export let marks = (vocab: Vocab): Rule[] => {
  let made = marking.get(vocab)
  if (!made) {
    marking.set(
      vocab,
      made = vocab.all.filter((c) => marked(vocab, c)).map(marker),
    )
  }
  return made
}

// One mark's rule, the same object for every vocabulary that declares the
// mark, and each vocabulary's list of them: a rule is parsed once and compiled
// once for each vocabulary (./rules.ts), and a graph reads the list as it is
// built.
let markers = new Map<string, Rule>()
let marking = new WeakMap<Vocab, Rule[]>()
let marker = (comp: string): Rule => {
  let rule = markers.get(comp)
  if (!rule) {
    markers.set(
      comp,
      rule = {
        name: `mark/${comp}`,
        phase: 'stamp',
        match: `.${comp}, !${comp}.at, *${comp}, #Vocab, #Actor, #Now`,
        run: (b: Bound) =>
          wear(comp, b.Vocab, moment(b), writer(b), undefined, b[comp] as Comp),
      },
    )
  }
  return rule
}

// One rule's patch: the component, narrowed to the properties this vocabulary
// declares. Nothing to write means no patch — the match's `+` clause has
// already added the component itself.
let wear = (
  comp: string,
  vocab: Vocab,
  now: string,
  actor: Actor,
  overrides?: Attribution,
  held?: Comp,
): Patch | undefined => {
  let m = mark(vocab, comp, now, actor, overrides, held)
  return m ? { [comp]: m } : undefined
}

/**
 * Add the identities storage created to the batch, so a client that generated
 * an eid learns the `num` assigned to it. Each entity is added by reference,
 * not copied — an adapter whose numbers the database picks (@yaks/d1) fills
 * the `num` in when its statements run, which happens after this phase and
 * before the caller sees the return value.
 *
 * An entity comes into being when it first carries a component, so only an
 * identity this batch gives one joins it. A spine storage minted because a
 * reference named it is a pointer to nothing: it stays out of the batch, so
 * nothing stamps it `created` and no client hears of an entity.
 */
export let births = (bundles: Bundle[], st: State): Bundle[] => {
  if (!st.born.length) return bundles
  let dead = new Set(st.killed)
  let given = new Set(
    bundles.filter(gives).map((b) => b.entity.eid),
  )
  return [
    ...bundles,
    ...st.born.filter((e) => !dead.has(e.eid) && given.has(e.eid))
      .map((e) => ({ entity: e })),
  ]
}
