// A store's side of its lexicon (./lexicons.ts): it tells the keeper the whole
// of it once for the fields it indexes, then the words each write brings that
// it has not told already. The whole reads every indexed text, so it is owed and
// told by an effect (@yaks/directory/lexicon); what fails is owed again.
import type { Bundle } from '@yaks/graph'
import type { Field } from './fields.ts'
import { lexemes } from './lexicon.ts'
import { fieldsSaid, type Lexicon, LIMIT } from './lexicons.ts'

/** What a store's host gives its lexicon. */
export type Teller = {
  /** the store's name, which the keeper keeps its lexicon under */
  store: () => string
  lexicon: () => Lexicon
  searchable: Field[]
  /** every indexed text the store holds */
  texts: () => Iterable<string[]>
  /** the fields the whole was last told under, kept beside the graph */
  mark: { get: () => string | null; put: (fields: string) => void }
  /** have {@link Telling.whole} told soon (@yaks/directory/lexicon) */
  owe: () => Promise<void>
  /** keep the store up for work behind a write's answer */
  wait: (work: Promise<void>) => void
  /** whether the store tells nothing now */
  asleep?: () => boolean
  /** hear a failure */
  failed: (error: unknown, request: string) => void
  /** the telling this one replaces, whose words stand under the same fields */
  before?: Telling | null
}

/** A store's lexicon as its host drives it. */
export type Telling = {
  fields: string
  /** the entries told already */
  told: Set<string>
  /** whether the whole is owed: never told, or told under other fields */
  unread: () => boolean
  /** tell the words a committed write brought */
  wrote: (bundles: Bundle[]) => void
  /** the whole, where it is owed */
  whole: () => { store: string; fields: string; words: string[] } | null
  /** the keeper holds the whole told under these fields */
  settled: (fields: string) => void
}

/**
 * ```ts
 * import { telling } from '@yaks/fts/telling'
 * import { lexicon } from '@yaks/fts/lexicons'
 * import { equal } from '@yaks/testing'
 *
 * let held = new Map()
 * let kept = lexicon({
 *   get: (key) => Promise.resolve(held.get(key)),
 *   put: (key, value) => Promise.resolve(void held.set(key, value)),
 *   delete: (key) => Promise.resolve(held.delete(key)),
 * })
 * let mark: string | null = null
 * let soups = telling({
 *   store: () => 'soups',
 *   lexicon: () => kept,
 *   searchable: [{ comp: 'doc', prop: 'title' }],
 *   texts: () => [['Tomato soup']],
 *   mark: { get: () => mark, put: (fields) => mark = fields },
 *   owe: () => Promise.resolve(),
 *   wait: () => {},
 *   failed: () => {},
 * })
 * let { store, fields, words } = soups.whole()!
 * await kept.put(store, fields, words)
 * soups.settled(fields)
 * equal(soups.unread(), false)
 * equal(await kept.admit([{ store: 'soups', fields: 'doc.title' }], 'bread'), [])
 * ```
 */
export let telling = (o: Teller): Telling => {
  let fields = fieldsSaid(o.searchable)
  let told = o.before?.fields == fields ? o.before.told : new Set<string>()
  let unread = () => o.mark.get() != fields
  // Whether the whole last read is still all the keeper needs: words that
  // failed to reach it since are in none it was told.
  let reading = false
  let reread = async () => {
    reading = false
    o.mark.put('')
    await o.owe()
  }
  let grow = async (words: string[]) => {
    let read = !unread()
    try {
      // A keeper that no longer holds what this store read (a restore forgot
      // it) is given the whole again.
      let whole = await o.lexicon().grow(o.store(), fields, words)
      if (read && !whole) await reread()
    } catch (error) {
      for (let w of words) told.delete(w)
      o.failed(error, 'lexicon grow')
      await reread()
    }
  }
  return {
    fields,
    told,
    unread,
    wrote: (bundles) => {
      if (o.asleep?.()) return
      let words = new Set<string>()
      for (let b of bundles) {
        for (let f of o.searchable) {
          let value = (b[f.comp] as Record<string, unknown> | null | undefined)
            ?.[f.prop]
          if (typeof value != 'string') continue
          for (let w of lexemes(value)) if (!told.has(w)) words.add(w)
        }
      }
      if (!words.size) return
      for (let w of words) told.add(w)
      o.wait(grow([...words]))
    },
    // It stops once it holds more than the keeper keeps, which then admits
    // every word.
    whole: () => {
      if (o.asleep?.() || !unread()) return null
      let words = new Set<string>()
      for (let row of o.texts()) {
        for (let v of row) for (let w of lexemes(v)) words.add(w)
        if (words.size > LIMIT) break
      }
      for (let w of words) told.add(w)
      reading = true
      return { store: o.store(), fields, words: [...words] }
    },
    settled: (said) => {
      if (reading && said == fields) o.mark.put(fields)
      reading = false
    },
  }
}
