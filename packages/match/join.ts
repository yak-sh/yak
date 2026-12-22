// The other bundles of a batch as a test on one bundle (@yaks/query batch.ts):
// some entity matches each of them so that every slot of one name holds the
// same value. The others come in the order their names reach them, so each is
// found through a value already held: by id, by a keyed property, or among the
// entities its own clauses narrow it to.

import type { Clause, Join, Slot } from '@yaks/query/core'
import type { Arm, Ctx, Test } from './clause.ts'
import { candidates, field } from './path.ts'
import { type Bundle, type Index, keyOf, live, reader } from './read.ts'

type Vars = ReadonlyMap<string, string>
type Reads = (b: Bundle, among: Index) => unknown

/** One bundle's slots as reads: each name, how to read it off a bundle, and
 * the stored property it is filed under, where it is one. */
let read = (ctx: Ctx, slots: Slot[]) =>
  slots.map(({ name, path }) => {
    let self = path.join('.') == 'entity.eid'
    let [hop, ...more] = ctx.v.aim(path.join('.'))
    let stored = !self && !more.length &&
      reader(ctx.v, hop.comp, hop.prop, ctx.computed)?.stored
    let value: Reads = self
      ? (b) => b.entity.eid
      : field(ctx, path.join('.'), true).read
    return { name, self, value, at: stored ? hop : undefined }
  })
type Read = ReturnType<typeof read>[number]

/** The values held with this bundle's added, or null where one disagrees.
 * Nothing equals an absent value, as in SQL. */
let hold = (slots: Read[], b: Bundle, among: Index, vars: Vars) => {
  let out = new Map(vars)
  for (let { name, value } of slots) {
    let key = keyOf(value(b, among))
    if (key === undefined || out.has(name) && out.get(name) !== key) return null
    out.set(name, key)
  }
  return out
}

/** A `join` clause compiled to its test. */
export let joining = (
  ctx: Ctx,
  c: Join,
  compile: (ctx: Ctx, c: Clause) => Arm,
): Test => {
  let mine = read(ctx, c.slots)
  let others = c.with.map((w) => {
    let { test, needs } = compile(ctx, w.query)
    let slots = read(ctx, w.slots)
    let near = (vars: Vars, among: Index): Iterable<Bundle> => {
      let self = slots.find((s) => s.self && vars.has(s.name))
      if (self) return [among.of(vars.get(self.name)!) ?? []].flat()
      let filed = among.keyed &&
        slots.find((s) => s.at && vars.has(s.name))
      return filed
        ? among.keyed!(filed.at!.comp, filed.at!.prop, vars.get(filed.name)!)
          .values()
        : candidates(needs, among)
    }
    return { test, slots, near }
  })
  let some = (i: number, vars: Vars, among: Index): boolean => {
    if (i == others.length) return true
    let { test, slots, near } = others[i]
    for (let b of near(vars, among)) {
      if (!live(b) || !test(b, among)) continue
      let next = hold(slots, b, among, vars)
      if (next && some(i + 1, next, among)) return true
    }
    return false
  }
  return (b, among) => {
    let vars = hold(mine, b, among, new Map())
    return !!vars && some(0, vars, among)
  }
}
