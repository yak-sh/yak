import type { Restored } from './trash.ts'
// Admission: what a batch is allowed to contain. Three rules, and each is a
// deliberate choice about which mistakes are loud and which are silent.
//
//   an undeclared component is refused  a component this graph's vocabulary
//                                       does not declare is a word it cannot
//                                       keep: a typo, or a package the graph
//                                       was not composed with, and a write
//                                       that said it saved a title it dropped
//                                       is worse than one that refused
//   an undeclared property is refused     on a component the vocabulary does
//                                       declare, an unrecognized property is a
//                                       typo, for the same reason
//   a server-owned property is refused    `stamped` properties are readable but
//                                       only trusted writers may write them;
//                                       a caller must send the patch it means,
//                                       not replay server-owned values
//
// A string property's value is cast to a string first (@yaks/vocab `cast`): the
// schema is what a reader gets back, so a number sent to a text property is
// stored, returned and broadcast as its text.
//
// Property values are validated against the vocabulary too — an enum member, a
// number where a number belongs, a scalar rather than a nested object. That is
// the vocabulary's own `check`, not a JSON Schema validator: this package
// depends on no validator, and a graph that wants full JSON Schema validation
// registers one as an `admit` hook.
//
// Every refusal here is a `Misfit`: the writer's code is wrong about the
// words. A bound a schema opts into (admit_schema.ts) refuses a value someone
// typed, on purpose, and stays a plain `Refused`.

import { cast, unknownComps, unknownProps, type Vocab } from '@yaks/vocab'
import type { Bundle, Comp } from './bundle.ts'
import { comps, dead, formed as shaped, reserved } from './bundle.ts'

import { Misfit, Refused, type Where } from './errors.ts'
import { prunable } from './prune.ts'
export { Misfit, misfit, Refused } from './errors.ts'

let serverOwned = (vocab: Vocab, at: Required<Where>): never => {
  let comp = vocab.comp(at.comp)
  let guidance = comp && !comp.writable.length && comp.description
    ? ` Leave ${at.comp} out of the patch. ${comp.description}`
    : ' Leave this property out of the patch.'
  throw new Misfit(
    `${at.comp}.${at.prop} is server-owned (stamped); only trusted writers may write it.${guidance}`,
    at,
  )
}

// The entity as its batch named it: the alias a created one was written
// under, which is the only name its writer knows it by.
let named = (b: Bundle) => b.$alias ?? b.entity.eid

/** Check what an untrusted caller named before normalization can remove or
 * replace it. The identity is not checked: it is the row's address, which no
 * client writes (`wire: false`), so a stamp it carries (`entity.archetype`) is
 * the read identity sent back whole, and {@link admit} drops it. */
export let unstamped = (
  bundles: Bundle[],
  vocab: Vocab,
  restored?: Restored,
): Bundle[] => {
  for (let b of bundles) {
    if (b.$at !== undefined) {
      throw new Refused(
        `${named(b)}: only a trusted write may date itself ($at)`,
      )
    }
    for (let name of Object.keys(b)) {
      let patch = reserved(name) ? undefined : b[name] as Comp | null
      if (!patch) continue
      for (let k of Object.keys(patch)) {
        if (vocab.prop(name, k)?.stamped && !restored?.(b, name, k)) {
          serverOwned(vocab, { eid: named(b), comp: name, prop: k })
        }
      }
    }
  }
  return bundles
}

export let formed = (
  bundles: unknown,
  create?: Parameters<typeof shaped>[1],
): Bundle[] => {
  let shapedBundles = shaped(bundles, create)
  shapedBundles.forEach(prunable)
  return shapedBundles
}

// One component patch, admitted: undeclared and server-owned properties refused,
// computed values dropped, writable values validated.
//
// A caller may write the client-writable properties, and the server-owned ones
// when it is trusted. A computed property (`computed: true`) is neither — it
// is derived, so there is nothing to write — and is dropped, except in a
// replica, which keeps the value the graph it copies derived.
let admitComp = (
  v: Vocab,
  eid: string,
  name: string,
  patch: Comp,
  trusted: boolean,
  replica: boolean,
  restored?: (property: string) => boolean,
): Comp | undefined => {
  let alien: string[] = []
  let kept: Comp = {}
  // What a replica's source derived: kept as it was sent, never checked, since
  // a derivation may answer wider than the words a client writes (a claimed
  // task's status is `wip`).
  let derived: Comp | undefined
  let ignored = false
  for (let k of Object.keys(patch)) {
    let p = v.prop(name, k)
    if (!p) {
      alien.push(k)
      continue
    }
    if (p.stamped && !trusted && !restored?.(k)) {
      ignored = true
      continue
    }
    // A computed property is never a write, so a patch of nothing else names
    // the component alone: a server's `task: { status: 'open' }` is a task.
    if (p.computed) {
      if (replica) (derived ??= {})[k] = patch[k]
      continue
    }
    kept[k] = patch[k]
  }
  // The refusal lists the vocabulary, not just the mistake: a caller writing a
  // property that does not exist has the wrong idea of this component, and the
  // properties it actually has are the shortest way to correct that.
  if (alien.length) {
    throw new Misfit(unknownProps(v, name, alien), {
      eid,
      comp: name,
      prop: alien[0],
    })
  }
  if (ignored && !Object.keys(kept).length) return undefined
  let cut = cast(v, name, kept)
  let authoritative = trusted || !!restored &&
      Object.keys(cut).some((p) => v.prop(name, p)?.stamped && restored(p))
  let errs = v.check(name, cut, { stamped: authoritative })
  if (errs.length) {
    // Which property is at fault, asked one at a time only once refused.
    let prop = Object.keys(cut).find((k) =>
      v.check(name, { [k]: cut[k] }, { stamped: authoritative }).length
    )
    throw new Misfit(errs.join('; '), { eid, comp: name, prop })
  }
  return derived ? { ...cut, ...derived } : cut
}

/** A reference written as the entity it names, `{eid}`, as the eid the
 * vocabulary stores. */
export let lowered = (bundles: Bundle[], vocab: Vocab): Bundle[] =>
  bundles.map((b) => {
    let out: Bundle | undefined
    for (let [name, comp] of comps(b)) {
      if (!comp) continue
      for (let [prop, v] of Object.entries(comp)) {
        let eid = (v as { eid?: unknown } | null)?.eid
        if (
          typeof eid != 'string' || vocab.prop(name, prop)?.category != 'ref'
        ) continue
        out ??= { ...b }
        out[name] = { ...(out[name] as Comp), [prop]: eid }
      }
    }
    return out ?? b
  })

/**
 * A replica's copy of rows another graph already admitted, with the components
 * and properties this vocabulary does not declare left out (@yaks/graph
 * `ApplyOpts.replica`): a copy holds only the words it was loaded with, so a
 * page or a phone on older code keeps hearing rows that have gained a word
 * since. A bundle left with nothing leaves the batch, unless it is a delete.
 */
export let known = (bundles: Bundle[], vocab: Vocab): Bundle[] =>
  bundles.flatMap((b) => {
    let sent = comps(b)
    let out: Bundle | undefined
    let left = sent.length
    for (let [name, patch] of sent) {
      let declared = !!vocab.comp(name)
      let alien = declared && patch
        ? Object.keys(patch).filter((k) => !vocab.prop(name, k))
        : []
      if (declared && !alien.length) continue
      out ??= { ...b }
      // A patch of nothing but unknown words says nothing here.
      if (!declared || alien.length == Object.keys(patch!).length) {
        delete out[name]
        left--
        continue
      }
      let kept = { ...patch } as Comp
      for (let k of alien) delete kept[k]
      out[name] = kept
    }
    if (!out) return [b]
    return left || dead(b) ? [out] : []
  })

/** How the refusal of an undeclared component ends: said once, or as each
 * refusal is made. */
export type Teach = string | (() => string)

/**
 * The admit phase: every bundle in the batch, reduced to what this caller may
 * write, or refused if it names a component or property this graph's
 * vocabulary does not declare, or a server-owned property. A bundle whose
 * components were all dropped is removed from the batch — it asked for nothing
 * this caller may write.
 * `trusted` admits server-owned properties; it is the calling program's
 * decision, never a client's. `teach` ends the refusal of an undeclared
 * component (@yaks/vocab `unknownComps`). A `replica` (trusted) keeps the
 * computed values its source sent.
 */
export let admit = (
  bundles: Bundle[],
  vocab: Vocab,
  trusted = false,
  teach?: Teach,
  replica = false,
  restored?: Restored,
): Bundle[] => {
  let alien = new Set<string>()
  for (let b of bundles) {
    for (let k of Object.keys(b)) {
      if (!reserved(k) && !vocab.comp(k)) alien.add(k)
    }
  }
  if (alien.size) {
    throw new Misfit(
      unknownComps([...alien], typeof teach == 'function' ? teach() : teach),
    )
  }
  if (!trusted) unstamped(bundles, vocab, restored)
  return lowered(bundles, vocab).flatMap((b) => {
    // The identity's stamps are the store's, and arrive only with an
    // identity copied from a read. Trusted code may state one, except the
    // archetype: the store derives it from the components, so one copied from
    // a read is stale once the write changes them, even from trusted code
    // marking a row it read. A replica's copy never comes here. @yaks/id's
    // entity{prefix, num} is no stamp: a write may state it (./storage.ts
    // `renumbering`).
    for (let k of Object.keys(b.entity)) {
      if (!vocab.prop('entity', k)?.stamped) continue
      if (trusted && k != 'archetype') continue
      b = { ...b, entity: { ...b.entity } }
      delete (b.entity as Comp)[k]
    }
    let sent = comps(b)
    if (!sent.length) return [b]
    let out: Bundle = { entity: b.entity }
    for (let k of Object.keys(b)) if (reserved(k)) out[k] = b[k]
    let kept = 0
    for (let [name, patch] of sent) {
      let info = vocab.comp(name)!
      // A component marked `wire: false` — the `entity` identity component,
      // for one — is not writable by a client.
      if (!info.wire && !trusted && !restored?.(b, name)) continue
      if (patch == null) {
        out[name] = null // removing a component needs no properties
        kept++
        continue
      }
      let admitted = admitComp(
        vocab,
        named(b),
        name,
        patch,
        trusted,
        replica && trusted,
        restored ? (p) => restored(b, name, p) : undefined,
      )
      if (!admitted) continue
      out[name] = admitted
      kept++
    }
    // A delete stands on its own: dropping every component the bundle also
    // carried does not cancel the delete.
    return kept || dead(b) ? [out] : []
  })
}
