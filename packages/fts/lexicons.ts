// The lexicons of many stores (./lexicon.ts), kept by whoever searches across
// them, so a search asks only the stores that could match its words.
//
// - A store tells its whole lexicon once for the fields it indexes (`put`).
//   Until then it is asked every time.
// - Every write after that adds the words it brought (`grow`). A grow that
//   arrives before the whole read is kept and joined to it, so a write racing
//   the read loses nothing.
// - An entry is only ever added to: a deleted row leaves its words behind,
//   which costs a store asked for nothing, never a hit lost.
// - An entry is good for the searchable fields it was read under. A search
//   names the fields each store indexes now, and a store whose entry was read
//   under others is asked.
// - A store whose lexicon outgrows {@link LIMIT} is asked every time: its
//   text admits nearly any word anyway.
import type { Field } from './fields.ts'
import { admits, joined } from './lexicon.ts'

/** Entries a lexicon keeps before it admits everything. */
export let LIMIT = 16_000

/** What one store's lexicon holds: the fields it was read under, whether the
 * whole store was read, and its sorted entries, or null for every word. */
export type Entry = { fields: string; whole: boolean; words: string[] | null }

/** What the object is asked: by stores and by the words a write brought. */
export type Lexicon = {
  admit(asked: { store: string; fields: string }[], words: string): Promise<
    string[]
  >
  grow(store: string, fields: string, words: string[]): Promise<boolean>
  put(store: string, fields: string, words: string[]): Promise<void>
  forget(store: string): Promise<void>
}

/** Where the lexicons are kept: one key per store. */
export type Kept = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<boolean>
}

/** The object's side, over its storage: one key per store. */
export let lexicon = (storage: Kept): Lexicon => {
  let held = new Map<string, Entry | null>()
  let read = async (store: string) => {
    if (!held.has(store)) {
      held.set(store, (await storage.get<Entry>(store)) ?? null)
    }
    return held.get(store)!
  }
  let keep = async (store: string, entry: Entry) => {
    held.set(store, entry)
    await storage.put(store, entry)
  }
  // The entry the words make, joined to what was read under the same fields.
  let added = (was: Entry | null, fields: string, words: string[]) => {
    let same = was?.fields == fields ? was : null
    if (same && !same.words) return null
    let all = joined(same?.words ?? [], words)
    return { same, words: all.length > LIMIT ? null : all }
  }
  return {
    admit: async (asked, words) => {
      let ask = await Promise.all(asked.map(async ({ store, fields }) => {
        let e = await read(store)
        return !e?.whole || e.fields != fields || !e.words ||
          admits(e.words, words)
      }))
      return asked.filter((_, i) => ask[i]).map((a) => a.store)
    },
    grow: async (store, fields, words) => {
      let was = await read(store)
      let next = added(was, fields, words)
      if (next && next.words?.length != next.same?.words?.length) {
        await keep(store, {
          fields,
          whole: !!next.same?.whole,
          words: next.words,
        })
      }
      return !!(was?.whole && was.fields == fields)
    },
    put: async (store, fields, words) => {
      let next = added(await read(store), fields, words)
      await keep(store, { fields, whole: true, words: next?.words ?? null })
    },
    forget: async (store) => {
      held.delete(store)
      await storage.delete(store)
    },
  }
}

/** The searchable fields a lexicon is read under, as one word. */
export let fieldsSaid = (searchable: Field[]): string =>
  searchable.map((f) => `${f.comp}.${f.prop}${f.on ? '@' + f.on : ''}`)
    .sort().join(' ')
