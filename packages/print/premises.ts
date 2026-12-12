import { answered, cosine } from '@yaks/embedding'
import { derivedEid } from '@yaks/graph'
import type { Store } from '@yaks/store'

export type Embed = (texts: string[]) => Promise<number[][]>
type Books = Pick<Store, 'query' | 'apply'>
type Row = {
  entity: { eid: string }
  story_premise: { text: string; vector: number[] }
}

// Start with Maya and common story shapes even in a new store.
let familiar = [
  'A moon garden.',
  'A child follows a firefly into a moon garden full of glowing flowers.',
  'A child grows a moon garden where flowers bloom in moonlight.',
  'A child helps a lost star find its way back to the sky.',
  'A magic door leads a child into an enchanted forest of talking animals.',
  'A child brings the missing colors back to a rainbow.',
]

// An unusual character can outweigh even an exact setting in a sentence
// embedding. Recognize the sample's setting when named directly, too.
let sample =
  /\b(?:(?:moon(?:lit|light)?|lunar)[\s-]+garden|garden (?:on|of) the moon)\b/i

// On Qwen3-Embedding 0.6B, one-sentence retellings of the moon garden
// scored .80–.92. The unrelated stories in the same sample scored up to .62.
let repeat = 0.75
let batch = 32

let row = (text: string, vector: Float32Array): Row => ({
  entity: {
    eid: derivedEid('story_premise|' + text.toLowerCase().replace(/\s+/g, ' ')),
  },
  story_premise: { text, vector: Array.from(vector) },
})

let vectors = async (embed: Embed, texts: string[], width?: number) => {
  let result = answered('spark', texts, await embed(texts))
  width ??= result[0].length
  if (
    result.some((v) =>
      v.length !== width || !v.every(Number.isFinite) || !v.some(Boolean)
    )
  ) throw new Error('Invalid story embeddings')
  return result
}

// Keep each vector beside its anonymous premise so the next book sees
// it immediately, even before the store's background indexing runs.
async function* history(db: Books, embed: Embed, width: number) {
  let after = ''
  while (true) {
    let page = await db.query<Row>(`.story_premise&.limit=${batch}${after}`)
    let stale = page.filter((r) => r.story_premise.vector.length !== width)
    if (stale.length) {
      let texts = stale.map((r) => r.story_premise.text)
      let fresh = await vectors(embed, texts, width)
      stale.forEach((r, i) => r.story_premise.vector = Array.from(fresh[i]))
      await db.apply(
        stale.map(({ entity, story_premise }) => ({
          entity,
          story_premise: { vector: story_premise.vector },
        })),
      )
    }
    yield page.map((r) => Float32Array.from(r.story_premise.vector))
    if (page.length < batch) return
    after = '&.after=' + page.at(-1)!.entity.eid
  }
}

let nearest = (vector: Float32Array, past: Float32Array[]) =>
  Math.max(...past.map((v) => cosine(vector, v)))

/** The writer supplies anonymous one-sentence ideas that all fit this
 * person. Keep the one furthest from its nearest predecessor, or keep
 * the author's own choice unconditionally. */
export let select = async (
  db: Books,
  embed: Embed,
  { premises, chosen }: { premises?: string[]; chosen?: string },
): Promise<{ premise: string } | { retry: true }> => {
  let ideas = (chosen == null ? premises ?? [] : [chosen])
    .map((text) => text.trim()).filter((text) =>
      text && (chosen || !sample.test(text))
    )
  if (!ideas.length) return { retry: true }
  let all = await vectors(embed, chosen ? ideas : [...ideas, ...familiar])
  let best = 0
  if (!chosen) {
    let defaults = all.slice(ideas.length)
    let scores = ideas.map((_, i) => nearest(all[i], defaults))
    for await (let page of history(db, embed, all[0].length)) {
      scores = scores.map((score, i) => Math.max(score, nearest(all[i], page)))
    }
    let lowest = Math.min(...scores)
    if (lowest >= repeat) return { retry: true }
    best = scores.indexOf(lowest)
  }
  let premise = ideas[best]
  await db.apply([row(premise, all[best])])
  return { premise }
}
