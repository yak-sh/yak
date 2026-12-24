// Full JSON Schema checks for properties that ask for them. A graph composes
// this plugin when it serves app vocabularies; the ordinary vocabulary check
// remains the lightweight type boundary for every other property.

import { numberOf, type NumericConstraint } from '@yaks/vocab/constraints'
import { errorsText, toolCheck } from '@yaks/vocab/tools'
import type { Vocab } from '@yaks/vocab'
import { after, toBase64 } from '@yaks/fp'
import { Refused } from './errors.ts'
import { type Bundle, type Comp, comps, dead } from './bundle.ts'
import { merged } from './gather.ts'
import type { Plugin, WriteHook } from './plugin.ts'

type Check = ReturnType<typeof toolCheck>

// A loaded vocabulary is fixed for its lifetime. Every graph over it uses the
// same schema validators; only the transaction's proposed rows differ.
let compiled = new WeakMap<Vocab, Map<string, Map<string, Check>>>()

// A schema without its $ids. A vocabulary's $id names a word across renames,
// and a $ref here is a pointer into the document, never a $id; the validator
// registers a $id nested in another $id'd schema twice and refuses it as a
// "Duplicate schema URI", as every minted package vocabulary nests them.
let anonymous = (s: unknown): unknown =>
  Array.isArray(s)
    ? s.map(anonymous)
    : s && typeof s == 'object'
    ? Object.fromEntries(
      Object.entries(s).filter(([k]) => k != '$id').map((
        [k, v],
      ) => [k, anonymous(v)]),
    )
    : s

// A property's nested $ref resolves in the document that declared it. An
// extension's property belongs to the extension document, not the base one.
let checks = (vocab: Vocab): Map<string, Map<string, Check>> => {
  let held = compiled.get(vocab)
  if (held) return held
  let out = new Map<string, Map<string, Check>>()
  for (let doc of vocab.docs) {
    let defs: unknown
    for (let [comp, def] of Object.entries(doc.$defs ?? {})) {
      if (def.component !== true && def.extends !== true) continue
      for (let [prop, schema] of Object.entries(def.properties ?? {})) {
        if (schema.validate !== true) continue
        let root: Record<string, unknown> = {
          ...anonymous(schema) as object,
          $schema: doc.$schema ??
            'https://json-schema.org/draft/2020-12/schema',
          $defs: defs ??= anonymous(doc.$defs),
        }
        let props = out.get(comp) ?? new Map<string, Check>()
        props.set(prop, toolCheck(root))
        out.set(comp, props)
      }
    }
  }
  compiled.set(vocab, out)
  return out
}

/// tree([{ id: 'root' }, { id: 'child', up: 'root' }], 'id', 'up') -> true
/// tree([{ id: 'root', up: 'root' }], 'id', 'up') -> false
/// tree([{ id: 'child', up: 'root' }, { id: 'root' }], 'id', 'up') -> false
/// tree([{ id: 'root' }, { id: 'root' }], 'id', 'up') -> false
/// tree([{ id: 'child', up: 'missing' }], 'id', 'up') -> false
/** Whether a flat tree (a property declaring `tree: {key, parent}`) names
 * each node once, after the parent it hangs from. */
export let tree = (value: unknown, key: string, parent: string): boolean => {
  if (!Array.isArray(value)) return false
  let seen = new Set<unknown>()
  for (let node of value) {
    if (!node || typeof node != 'object') return false
    let fields = Object.fromEntries(Object.entries(node))
    let name = fields[key], above = fields[parent]
    if (typeof name != 'string' || !name || seen.has(name)) return false
    if (above != null && !seen.has(above)) return false
    seen.add(name)
  }
  return true
}

let bounds = (vocab: Vocab): Map<string, NumericConstraint[]> =>
  new Map(vocab.all.flatMap((name) => {
    let said = vocab.def(name)?.constraints ?? []
    return said.length ? [[name, said]] : []
  }))

/** Validate opted-in schemas and numeric bounds on the complete proposed row.
 * Install this after other write hooks so none can rewrite a checked value. */
export let admitSchema = (
  vocab: Vocab,
  { replica }: { replica?: boolean } = {},
): Plugin => {
  let said = checks(vocab), limited = bounds(vocab)
  if (!said.size && !limited.size) return { name: 'schema' }
  let names = new Set([...said.keys(), ...limited.keys()])
  let required = new Map([...names].map((name) => [
    name,
    vocab.def(name)?.required ?? [],
  ]))
  let check: WriteHook = (bundles, tx) => {
    let touched = new Map<string, Set<string>>()
    // Each entity as its batch named it: a created one by its alias.
    let called = new Map<string, string>()
    for (let b of bundles) {
      if (b.$alias) called.set(b.entity.eid, b.$alias)
      for (let [comp] of comps(b)) {
        if (!names.has(comp)) continue
        let held = touched.get(b.entity.eid) ?? new Set<string>()
        held.add(comp)
        touched.set(b.entity.eid, held)
      }
    }
    if (!touched.size) return bundles
    return after(tx.get([...touched.keys()], [...names]), (prior) => {
      let rows = new Map<string, Bundle>(prior.map((b) => [b.entity.eid, b]))
      let gone = new Set<string>()
      for (let b of bundles) {
        let eid = b.entity.eid
        if (!touched.has(eid)) continue
        if (dead(b)) {
          rows.delete(eid)
          gone.add(eid)
        } else if (!gone.has(eid)) {
          let was = rows.get(eid)
          rows.set(eid, merged(was && !dead(was) ? was : null, b))
        }
      }
      for (let [eid, affected] of touched) {
        let row = rows.get(eid)
        if (!row) continue
        let at = (comp: string, prop: string) => ({
          eid: called.get(eid) ?? eid,
          comp,
          prop,
        })
        for (let comp of affected) {
          let value = row[comp] as Comp | undefined
          if (!value) continue
          for (let prop of required.get(comp) ?? []) {
            // A replica can lack a server-owned stamp until acceptance.
            if (
              value[prop] == null &&
              !(replica && vocab.prop(comp, prop)?.stamped)
            ) {
              throw new Refused(`${comp}.${prop} is required`, at(comp, prop))
            }
          }
          for (let [prop, verify] of said.get(comp) ?? []) {
            if (value[prop] == null) continue
            let propValue = value[prop]
            // JSON Schema describes the encoded representation. Only a
            // declared binary property projects to it; the stored row and
            // caller's bytes remain untouched.
            let input = vocab.prop(comp, prop)?.scalar == 'binary' &&
                propValue instanceof Uint8Array
              ? toBase64(propValue)
              : propValue
            let errors = verify(input)
            if (errors.length) {
              throw new Refused(
                `${comp}.${prop}: ${errorsText(errors)}`,
                at(comp, prop),
              )
            }
            let shape = vocab.def(comp)?.properties?.[prop]?.tree
            if (shape && !tree(value[prop], shape.key, shape.parent)) {
              throw new Refused(
                `${comp}.${prop}: names must be unique and ` +
                  'parents must precede their children',
                at(comp, prop),
              )
            }
          }
          for (let limit of limited.get(comp) ?? []) {
            let amount: number
            try {
              amount = numberOf(limit.value, value)
            } catch (error) {
              throw new Refused(
                `${comp}.${limit.name}: ${error}`,
                at(comp, limit.name),
              )
            }
            if (amount > limit.maximum) {
              throw new Refused(
                `${comp}.${limit.name}: ${limit.message} ` +
                  `(${amount} > ${limit.maximum})`,
                at(comp, limit.name),
              )
            }
          }
        }
      }
      return bundles
    })
  }
  return {
    name: 'schema',
    admission: () => true,
    beforeWrite: (bundles) =>
      bundles.some((b) => comps(b).some(([name]) => names.has(name)))
        ? check
        : undefined,
  }
}
