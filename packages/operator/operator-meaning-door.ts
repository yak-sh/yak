// What was said in an Operator's store, ranked by meaning for a step run
// outside it. The vectors and the embedder are the object's, so it embeds the
// words and ranks them, among what the reader it is told of may see.
import { answered } from '@yaks/effects/work'
import type { Meaning } from '@yaks/host'
import type { Reader } from './operator-access.ts'
import type { OperatorStore } from './operator-store.ts'

/** Where a store ranks by meaning. */
export let MEANING = '/meaning'

type Asked = {
  reader: Reader
  words: string
  opts?: Omit<NonNullable<Parameters<Meaning>[1]>, 'vector'>
}

/** That path, for a host to serve to requests it trusts and to nobody else. A
 * store that keeps no vectors finds nothing. */
export let meaningDoor = async (
  { meaningFor }: Pick<OperatorStore, 'meaningFor'>,
  request: Request,
): Promise<Response> => {
  let { reader, words, opts } = await request.json() as Asked
  // Without a reader every row would be in sight.
  if (!reader?.person) throw new Error('a search by meaning names its reader')
  return Response.json(await meaningFor?.(reader)(words, opts) ?? [])
}

/** `OperatorStore.meaningFor` over the door. What shares a query's vector
 * between searches stays behind: the object embeds the words itself. */
export let meaningOver = (
  go: (path: string, init?: RequestInit) => Promise<Response>,
): NonNullable<OperatorStore['meaningFor']> =>
(reader) =>
async (words, { vector: _, ...opts } = {}) => {
  let asked: Asked = { reader, words, opts }
  return await answered(
    await go(MEANING, { method: 'POST', body: JSON.stringify(asked) }),
  ) as Awaited<ReturnType<Meaning>>
}
