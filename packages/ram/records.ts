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

// Whether every word is stored under its own label, so a stored record is
// already its label projection.
let unnamed = (v: Vocab): boolean =>
  v.all.every((c) =>
    v.stored(c) == c && v.props(c).every((p) => v.stored(c, p) == p)
  )

// Whether a bundle holds only what a record keeps: no removed component, and
// none of the pipeline's `$` keys.
let settled = (b: Bundle): boolean => {
  for (let name in b) if (b[name] == null || name[0] == '$') return false
  return true
}

// One stored record beside the label projection last read from it.
type Held = { row: RecordOf; bundle?: Bundle; era: number }

export let records = (vocab: () => Vocab) => {
  let rows = new Map<Eid, Held>()
  // The record behind a projection that differs from it, so putting a bundle
  // back (a rollback) restores its very record. A record already keyed by its
  // labels is its own projection, and is not listed.
  let recorded = new WeakMap<Bundle, Held>()
  let era = 0
  let current: Vocab | undefined
  let words: ReturnType<typeof label>
  let plain = false
  let names = () => {
    let next = vocab()
    if (current !== next) {
      words = label(current = next)
      plain = unnamed(next)
    }
    return words
  }
  let read = (held: Held): Bundle => {
    if (held.bundle && held.era == era) return held.bundle
    let { comp, prop } = names()
    let bundle = (plain ? held.row : named(held.row, comp, prop)) as Bundle
    held.bundle = bundle
    held.era = era
    if (bundle !== held.row) recorded.set(bundle, held)
    return bundle
  }
  return {
    relabel: () => {
      era++
    },
    get: (eid: Eid) => {
      let held = rows.get(eid)
      return held && read(held)
    },
    set: (eid: Eid, bundle: Bundle) => {
      names()
      if (plain && settled(bundle)) {
        rows.set(eid, { row: bundle as RecordOf, bundle, era })
        return bundle
      }
      let held = recorded.get(bundle)
      if (!held) {
        let { stored } = vocab()
        held = { row: named(bundle, stored, stored), era }
      }
      rows.set(eid, held)
      return read(held)
    },
    delete: (eid: Eid) => rows.delete(eid),
    values: function* () {
      for (let held of rows.values()) yield read(held)
    },
    [Symbol.iterator]: function* () {
      for (let [eid, held] of rows) yield [eid, read(held)] as const
    },
  }
}
