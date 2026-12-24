// Which app stores a search could find anything in, known without waking them
// (T-133890). The connector's `search` used to ask every store in reach, twice
// (the hits, then their bundles), and waited on the slowest: 85 hops and about
// 800 ms for an account with forty apps, most of whose stores held nothing
// the words could match.
//
// Each app store tells its lexicon (@yaks/fts/telling) to one object, the
// `Lexicon`, which keeps them all (@yaks/fts/lexicons). A search asks that
// object which stores in reach could match, and asks only those. Anything here
// failing asks every store, and the tracker hears.
import { fields } from '@yaks/fts/fields'
import { fieldsSaid, type Lexicon, lexicon } from '@yaks/fts/lexicons'
import { split } from '@yaks/fts'
import { storeName } from './directory.ts'
import { declarationOf } from './declaration.ts'
import type { Env } from './env.ts'
import type { Reach } from './reach.ts'
import { appVocab } from './vocab.ts'
import { caught } from '@yaks/workerd/defects'
import { Durable, type State } from '@yaks/durable-object/object'
import { sharing } from '@yaks/workerd/shared'

/** The binding: one object holds every store's lexicon. */
export type Lexicons = {
  idFromName(name: string): unknown
  get(id: unknown): Lexicon
}

/** The one object (index.ts `Lexicon`): it holds no graph, only one key per
 * store in its counted keys, which every app store's writes `grow`, and each
 * of its methods is an entry of its own. */
export class LexiconStore extends Durable implements Lexicon {
  #held: Lexicon
  constructor(ctx: State, _env: Env) {
    super(ctx, {
      report: (e, entry) => caught(e, { request: `lexicon ${entry}` }),
    })
    this.#held = lexicon(this.keys)
  }
  admit(asked: { store: string; fields: string }[], words: string) {
    return this.enter('admit', () => this.#held.admit(asked, words))
  }
  grow(store: string, fields: string, words: string[]) {
    return this.enter('grow', () => this.#held.grow(store, fields, words))
  }
  put(store: string, fields: string, words: string[]) {
    return this.enter('put', () => this.#held.put(store, fields, words))
  }
  forget(store: string) {
    return this.enter('forget', () => this.#held.forget(store))
  }
}

/** The one object, off its binding. */
export let lexiconOf = (ns: Lexicons): Lexicon =>
  ns.get(ns.idFromName('lexicon'))

// What each declaration indexes, by the key it is kept under: a declaration
// never changes once written (declaration.ts), so neither does this.
let said = new Map<string, string>()
let SAID = 256

let indexed = (env: Env, r: Reach): Promise<string> => {
  let key = `${r.app.eid} ${r.app.source ?? ''} ${r.app.declaration ?? ''} ${
    r.app.version ?? ''
  }`
  return sharing(
    said,
    key,
    () =>
      declarationOf(env, r.space, r.app)
        .then((d) => fieldsSaid(fields(appVocab(d.vocab)))),
    SAID,
  )
}

// Words a lexicon can judge: plain words and quoted runs. Anything of the
// query grammar (`.doc`, `a=b`, `x | y`, a group) is asked of every store.
let plain = (words: string) =>
  split(words).every((w) => !/^[.!?(|&^-]/.test(w) && !/[=<>~&|()]/.test(w))

/**
 * The stores in reach a search for these words could find anything in. A
 * store with no whole lexicon under its current fields is always among them.
 */
export let narrowed = async (
  env: Env,
  reach: Reach[],
  words: string,
): Promise<Reach[]> => {
  if (!env.LEXICON || reach.length < 2 || !plain(words)) return reach
  try {
    let asked = await Promise.all(reach.map(async (r) => ({
      r,
      store: storeName(r.space, r.app),
      fields: await indexed(env, r).catch(() => ''),
    })))
    let ask = new Set(
      await lexiconOf(env.LEXICON).admit(
        asked.filter((a) => a.fields).map(({ store, fields }) => ({
          store,
          fields,
        })),
        words,
      ),
    )
    return asked.filter((a) => !a.fields || ask.has(a.store)).map((a) => a.r)
  } catch (e) {
    caught(e, { request: 'lexicon' })
    return reach
  }
}
