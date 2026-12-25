/** What a host composes a FaceStore from: recognition behind the space's
 * consent, inference paid for by the second, a consent withdrawn, and the
 * answer to a page asking for matches. The host lends the storage, the
 * consent and the budget; this is the rest. */
import type { Graph } from '@yaks/graph'
import type { ImageIndex } from '@yaks/embedding'
import { CallError } from '@yaks/tools/errors'
import { busyAfter, type Fetch, photos } from './client.ts'
import { type FaceStore, off } from './photo.ts'
import {
  clusters,
  matches,
  notableFinds,
  personSuggestions,
  reviewMatches,
  suggestions,
} from './matches.ts'

/** The terms shown beside the space owner’s activation. */
export let RECOGNITION_TERMS: string = '2026-11-28'

/** The space's consent to recognition, a token that changes when it is
 * withdrawn or given again; undefined while it is off. */
export type Consent = () => Promise<string | undefined>

/** Keeps vectors made under the consent `accepted`, refused once it changed:
 * which faces were kept. */
export let keeping =
  (consent: Consent, accepted: string, index: ImageIndex) =>
  async (vectors: Map<string, Float32Array>): Promise<Set<string>> => {
    if (await consent() != accepted) {
      throw new CallError(
        'disabled',
        'Face recognition was turned off or changed',
      )
    }
    return vectors.size ? await index.putAll(vectors) : new Set()
  }

/** Recognition over `index` while consent holds: a vector kept after the
 * consent it began under changed is refused. `search` runs a read with the
 * index the graph's image search ranks by. */
export let recognition = (
  consent: Consent,
  index: () => ImageIndex,
  search: <T>(index: ImageIndex, run: () => T) => T,
): NonNullable<FaceStore['recognition']> =>
async () => {
  let accepted = await consent()
  if (!accepted) return
  let at = index()
  return {
    get: at.get,
    has: (eids) => Promise.resolve(new Set(eids.filter((eid) => at.get(eid)))),
    search: (run) => search(at, run),
    drop: at.drop,
    keep: keeping(consent, accepted, at),
  }
}

/** What a second of inference costs. A call is held at a minute. */
export let SECOND = 0.00002056
let MINUTE = 60

/** A hold on the space's budget for `dollars`, settled at what was spent. */
export type Hold = (dollars: number) => Promise<{
  settle(dollars: number): Promise<unknown>
  release(): Promise<unknown>
}>

/** Inference through `fetch`, each call held at a minute and settled at its
 * seconds; a busy answer releases the hold. Embedding needs consent. */
export let paid = (
  fetch: Fetch | undefined,
  consent: Consent,
  hold: Hold,
): FaceStore['photos'] =>
  photos(async (request) => {
    if (!fetch) throw new Error('Face inference is unbound in this store')
    if (
      ['/embed', '/index'].includes(new URL(request.url).pathname) &&
      !await consent()
    ) throw off()
    let held = await hold(MINUTE * SECOND)
    let start = performance.now()
    let busy = false
    try {
      let response = await fetch(request)
      busy = busyAfter(response) != null
      return response
    } finally {
      if (busy) await held.release()
      else {
        await held.settle(
          Math.min(MINUTE, (performance.now() - start) / 1000) * SECOND,
        )
      }
    }
  })

/** Forgets every face vector: the index and each face's mark. */
export let forget = async (
  graph: Graph,
  index: ImageIndex,
): Promise<void> => {
  index.clear()
  let rows = await graph.read('.face_embedded')
  if (rows.length) {
    await graph.apply(
      rows.map((row) => ({ entity: row.entity, face_embedded: null })),
    )
  }
}

/** The answer to a page asking for matches: a photo's notable finds, a
 * face's or a person's matches and suggestions, or, asking for none, the
 * clusters a page at a time. */
export let answer = async (
  query: URLSearchParams,
  graph: Graph,
  store: FaceStore,
): Promise<{ enabled: boolean } & Record<string, unknown>> => {
  let index = await store.recognition?.()
  let photo = query.get('photo')
  if (photo) {
    let finds = index
      ? await index.search(() =>
        notableFinds(graph, photo, index.get, store.read)
      )
      : []
    return { enabled: !!index, finds }
  }
  if (!index) return { enabled: false, matches: [], clusters: [] }
  let anchor = query.get('face')
  let person = query.get('person')
  if (!anchor && !person) {
    let page = await clusters(
      graph,
      index.get,
      store.read,
      query.get('after') ?? undefined,
      query.has('limit') ? Number(query.get('limit')) : undefined,
    )
    return { enabled: true, ...page }
  }
  let found = await index.search(() =>
    person
      ? personSuggestions(
        graph,
        person,
        index.get,
        store.read,
        query.has('grouped'),
      )
      : query.get('review') == '1'
      ? reviewMatches(graph, anchor!, index.get, store.read)
      : query.get('suggest') == '1'
      ? suggestions(graph, anchor!, index.get, store.read)
      : matches(
        graph,
        anchor!,
        index.get,
        store.read,
        query.get('untagged') == '1',
      )
  )
  return { enabled: true, matches: found }
}
