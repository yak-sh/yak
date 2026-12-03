// The stored record is keyed by vocabulary identity. Its bundle is the
// label projection shared by reads, indexes and the transaction's undo log.
import type { Bundle, Comp, Eid } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'

type RecordOf = { entity: Bundle['entity']; [key: string]: Comp | undefined }

let renamed = (
  cells: Comp,
  name: string,
  prop: (c: string, p: string) => string,
): Comp => {
  let keys = Object.keys(cells)
  for (let i = 0; i < keys.length; i++) {
    let key = keys[i]
    let next = prop(name, key)
    if (next != key) {
      let entries: [string, unknown][] = []
      for (let j = 0; j < i; j++) entries.push([keys[j], cells[keys[j]]])
      entries.push([next, cells[key]])
      for (let j = i + 1; j < keys.length; j++) {
        let key = keys[j]
        entries.push([prop(name, key), cells[key]])
      }
      return Object.fromEntries(entries)
    }
  }
  return cells
}

let named = (
  b: Bundle,
  comp: (name: string) => string,
  prop: (comp: string, name: string) => string,
): RecordOf => {
  let entries: [string, Comp][] | undefined
  let keys = Object.keys(b)
  for (let i = 0; i < keys.length; i++) {
    let name = keys[i]
    if (name == 'entity') continue
    let value = b[name] as Comp | null | undefined
    let next = value == null || name[0] == '$' ? undefined : comp(name)
    let cells = next === undefined ? undefined : renamed(value!, name, prop)
    if (!entries && (next != name || cells !== value)) {
      entries = []
      for (let j = 0; j < i; j++) {
        let key = keys[j]
        if (key != 'entity') entries.push([key, b[key] as Comp])
      }
    }
    if (entries && next !== undefined) entries.push([next, cells!])
  }
  return entries
    ? { entity: b.entity, ...Object.fromEntries(entries) }
    : b as RecordOf
}

let label = (v: Vocab) => ({
  comp: (c: string) => {
    let w = v.word(c)
    return w && 'comp' in w && !w.prop ? w.comp : c
  },
  prop: (c: string, p: string) => {
    let w = v.word(p)
    return w && 'comp' in w && w.prop && v.stored(w.comp) == c ? w.prop : p
  },
})

export let records = (vocab: () => Vocab) => {
  let rows = new Map<Eid, RecordOf>()
  let bundles = new WeakMap<RecordOf, Bundle>()
  let recorded = new WeakMap<Bundle, RecordOf>()
  let current: Vocab | undefined
  let words: ReturnType<typeof label>
  let names = () => {
    let next = vocab()
    if (current !== next) words = label(current = next)
    return words
  }
  let read = (row: RecordOf): Bundle => {
    let held = bundles.get(row)
    if (held) return held
    let { comp, prop } = names()
    let bundle = named(row, comp, prop) as Bundle
    bundles.set(row, bundle)
    recorded.set(bundle, row)
    return bundle
  }
  return {
    relabel: () => {
      bundles = new WeakMap()
    },
    get: (eid: Eid) => {
      let row = rows.get(eid)
      return row && read(row)
    },
    set: (eid: Eid, bundle: Bundle) => {
      let { stored } = vocab()
      let row = recorded.get(bundle) ?? named(bundle, stored, stored)
      rows.set(eid, row)
      return read(row)
    },
    delete: (eid: Eid) => rows.delete(eid),
    values: function* () {
      for (let row of rows.values()) yield read(row)
    },
    [Symbol.iterator]: function* () {
      for (let [eid, row] of rows) yield [eid, read(row)] as const
    },
  }
}
