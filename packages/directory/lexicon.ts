// A child stack's whole lexicon told to whoever searches across stores
// (@yaks/fts/lexicons). The store reads its own words, over its door or beside
// it, and whoever reaches the keeper tells them.
import type { Handlers } from '@yaks/effects'
import type { Lexicon } from '@yaks/fts/lexicons'
import type { Telling } from '@yaks/fts/telling'
import { type Go, posting } from '@yaks/tools/over'

type Told = NonNullable<ReturnType<Telling['whole']>>

/** A store's whole lexicon, and the word that its keeper holds it. */
export type Whole = {
  whole: () => Told | null | Promise<Told | null>
  settled: (fields: string) => void | Promise<void>
}

/** What a host lends the effect: no keeper, nobody to tell. */
export type Lexicons = {
  words: Whole
  keeper: (() => Pick<Lexicon, 'put'>) | null
}

export let telling = ({ words, keeper }: Lexicons): Handlers => ({
  tell_lexicon: async () => {
    let told = keeper && await words.whole()
    if (!told) return
    await keeper!().put(told.store, told.fields, told.words)
    await words.settled(told.fields)
  },
})

let WHOLE = '/lexicon/whole'
let SETTLED = '/lexicon/settled'

/** Those paths, for a store to serve to requests it trusts and to nobody else
 * (@yaks/api `Options.trusted`). */
export let lexiconDoor = (
  words: () => Whole | null,
): Record<string, (request: Request) => Promise<Response>> => ({
  [WHOLE]: async () => Response.json(await words()?.whole() ?? null),
  [SETTLED]: async (request) => {
    let { fields } = await request.json() as { fields: string }
    await words()?.settled(fields)
    return Response.json(null)
  },
})

/** The host's half, which `go` carries to the store. */
export let lexiconOver = (go: Go): Whole => {
  let post = posting(go)
  return {
    whole: () => post(WHOLE, {}),
    settled: async (fields) => {
      await post(SETTLED, { fields })
    },
  }
}
