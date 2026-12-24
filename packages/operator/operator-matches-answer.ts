/**
 * What a server answers for a space's Matches page (./operator-matches.ts):
 * its row, read from the rounds in the space's Operator store as one person
 * taps through them (@yaks/trial/pick), and a file a side of a round is.
 *
 * @module
 */
import type { Bucket } from '@yaks/blob'
import type { Bundle, Graph } from '@yaks/graph'
import { pick, rounds, tapping } from '@yaks/trial/pick'
import type { Space } from '@yaks/platform/directory-types'
import {
  matchesOf,
  matchesPage,
  matchesRow,
  type Pick as Picked,
  sideFile,
} from './operator-matches.ts'
import { fileAnswer } from '@yaks/platform/space-file'

/** The Matches page of `space` as `person` reads it from its Operator's
 * store: its rounds, or with `round` that one. */
export let matchesRead = async (
  g: Graph,
  person: string,
  space: string,
  round: string,
): Promise<Bundle[]> => [
  matchesRow(
    space,
    round,
    round
      ? await tapping(g, person, round)
      : { rounds: await rounds(g, person) },
  ),
]

/** Write `person`'s pick and answer the round as it then stands. */
export let matchesPicked = async (
  g: Graph,
  person: string,
  { space, round, pair, chose, why }: Picked,
): Promise<Bundle[]> => {
  await pick(g, person, round, pair, { chose, why })
  return matchesRead(g, person, space, round)
}

/** The file a side of a round is (`?round=<round>&side=<eid>`), or undefined
 * for a request that names none. `read` asks the space's Operator store as
 * the person. Only a side the page draws is answered (`sideFile`). */
export let sideAnswer = async (
  req: Request,
  bucket: Pick<Bucket, 'get'>,
  space: Pick<Space, 'eid' | 'store'>,
  read: (line: string) => Promise<Bundle[]>,
): Promise<Response | undefined> => {
  let q = new URL(req.url).searchParams
  if (!q.has('side')) return undefined
  let rows = await read(matchesPage(space.eid, q.get('round') ?? ''))
    .catch((e) => e?.status == 404 ? [] : Promise.reject(e))
  let file = sideFile(matchesOf(rows), q.get('side'))
  return file
    ? fileAnswer(bucket, space, file, req)
    : new Response('That file is missing.', { status: 404 })
}
