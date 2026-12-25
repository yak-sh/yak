// The store's rows, each held as the bundle its readers get, under the labels
// of the vocabulary in force. Identities are what outlast a rename, so they are
// worked out when a vocabulary is relabeled, not on every write.
import type { Bundle, Comp, Eid } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'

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
): Bundle => {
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
  return entries ? { entity: b.entity, ...Object.fromEntries(entries) } : b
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

// The label each word a writer uses is read back under, worked out once per
// vocabulary: a name may be written in a longer form than its label.
type Word = { comp: string; props: Map<string, string> }
let spelling = (v: Vocab) => {
  let { comp, prop } = label(v)
  // Where every word is stored under its own label, no name needs a look.
  let plain = v.all.every((c) =>
    v.stored(c) == c && v.props(c).every((p) => v.stored(c, p) == p)
  )
  let words = new Map<string, Word>()
  let word = (c: string): Word => {
    let held = words.get(c)
    if (!held) {
      words.set(c, held = { comp: comp(v.stored(c)), props: new Map() })
    }
    return held
  }
  let cell = (c: string, w: Word, p: string): string => {
    let held = w.props.get(p)
    if (held === undefined) {
      w.props.set(p, held = prop(v.stored(c), v.stored(c, p)))
    }
    return held
  }
  // Whether a bundle is a record already: every name its own label, no removed
  // component, and none of the pipeline's `$` keys.
  let settled = (b: Bundle): boolean => {
    for (let c in b) {
      if (c == 'entity') continue
      let cells = b[c] as Comp | null | undefined
      if (cells == null || c[0] == '$') return false
      if (plain) continue
      let w = word(c)
      if (w.comp != c) return false
      for (let p in cells) if (cell(c, w, p) != p) return false
    }
    return true
  }
  return (b: Bundle): Bundle =>
    settled(b)
      ? b
      : named(b, (c) => word(c).comp, (c, p) => cell(c, word(c), p))
}

export let records = (vocab: () => Vocab) => {
  let rows = new Map<Eid, Bundle>()
  let current: Vocab | undefined
  let spelled: ReturnType<typeof spelling>
  return {
    /** Every row under the labels its words have now, from those of `was`. */
    relabel: (was: Vocab) => {
      let { comp, prop } = label(vocab())
      for (let [eid, b] of rows) {
        rows.set(
          eid,
          named(
            b,
            (c) => comp(was.stored(c)),
            (c, p) => prop(was.stored(c), was.stored(c, p)),
          ),
        )
      }
    },
    get: (eid: Eid) => rows.get(eid),
    set: (eid: Eid, bundle: Bundle) => {
      let next = vocab()
      if (current !== next) spelled = spelling(current = next)
      let row = spelled(bundle)
      rows.set(eid, row)
      return row
    },
    delete: (eid: Eid) => rows.delete(eid),
    values: () => rows.values(),
    [Symbol.iterator]: () => rows[Symbol.iterator](),
  }
}
