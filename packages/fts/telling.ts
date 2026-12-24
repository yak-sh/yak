// A store's side of its lexicon (./lexicons.ts): it tells the keeper the whole
// of it once for the fields it indexes, then the words each write brings that
// it has not told already. The host says when the whole is read (`read`), since
// that reads every indexed text; what fails is owed again.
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
  /** have {@link Telling.read} called soon */
  owe: () => Promise<void>
  /** keep the store up for work behind a write's answer */
  wait: (work: Promise<void>) => void
  /** whether the store tells nothing now */
  asleep?: () => boolean
  /** hear a failure; true when it only asks to be tried again soon */
  failed: (error: unknown, request: string) => boolean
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
  /** tell the whole, where it is owed */
  read: () => Promise<void>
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
 *   failed: () => false,
 * })
 * await soups.read()
 * equal(soups.unread(), false)
 * equal(await kept.admit([{ store: 'soups', fields: 'doc.title' }], 'bread'), [])
 * ```
 */
export let telling = (o: Teller): Telling => {
  let fields = fieldsSaid(o.searchable)
  let told = o.before?.fields == fields ? o.before.told : new Set<string>()
  let unread = () => o.mark.get() != fields
  let reread = async () => {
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
    // every word. A failure is read again at the store's next wake, so a
    // keeper that is down wakes no store that sleeps.
    read: async () => {
      if (o.asleep?.() || !unread()) return
      try {
        let words = new Set<string>()
        for (let row of o.texts()) {
          for (let v of row) for (let w of lexemes(v)) words.add(w)
          if (words.size > LIMIT) break
        }
        await o.lexicon().put(o.store(), fields, [...words])
        for (let w of words) told.add(w)
        o.mark.put(fields)
      } catch (error) {
        if (o.failed(error, 'lexicon read')) await o.owe()
      }
    },
  }
}
