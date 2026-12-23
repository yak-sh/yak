// A space's Matches (D-453, T-160577): where its members tap between the
// sides of a round of pair matches, most often drafts of one of its apps, at
// `/<space>/matches` (@yaks/platform/routes `talkPath('matches', …)`).
// The rounds and every pick are @yaks/trial's, in the space's Operator store
// (operator-trials.ts `matching`). The page is a view over the page graph
// (@yaks/platform/operator-matches-view); this
// serves a picture a side of a round is.
import {
  matchesOf,
  matchesPage,
  type Tapped,
} from '@yaks/platform/operator-matches'
import type { Bundle } from '@yaks/graph'
import type { Env } from './env.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Who } from './session.ts'
import { storeQuery } from './build-door.ts'
import { fileAnswer } from './updates.ts'

/** A picture a side of a round is (`?round=<round>&side=<eid>`), undefined
 * for a read that names none. The page draws only the sides its round's row
 * holds: the pair to pick in, and each side already placed. */
export let sideAnswer = async (
  req: Request,
  env: Env,
  space: Space,
  who: Who,
): Promise<Response | undefined> => {
  let q = new URL(req.url).searchParams
  if (!q.has('side')) return undefined
  let rows = await storeQuery(
    env,
    space,
    who,
    matchesPage(space.eid, q.get('round') ?? ''),
  ).catch((e) => e?.status == 404 ? [] : Promise.reject(e)) as Bundle[]
  let read = matchesOf(rows)
  let sides: Tapped[] = read && 'round' in read
    ? [
      ...read.card ? [read.card.first, read.card.second] : [],
      ...read.places.map((p) => p.shown),
    ]
    : []
  let file = sides.find((s) => s.entity.eid == q.get('side'))?.artifact as
    | { address?: string; media_type?: string }
    | undefined
  return file?.address
    ? fileAnswer(env, space, {
      address: file.address,
      media_type: String(file.media_type ?? ''),
    }, req)
    : new Response('That file is missing.', { status: 404 })
}
