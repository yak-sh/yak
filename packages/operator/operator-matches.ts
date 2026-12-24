/**
 * What a space's Matches page (./operator-matches-view.ts) is drawn from, as
 * the tab's page graph holds it (D-475 step 4), and what it writes there.
 *
 * - `matchesPage{space, round, …}`: the rounds a member may pick in, with
 *   round empty (`rounds`), or one round as they tap through it (its pair to
 *   pick in next, how many are left, where each side stands). The rounds and
 *   every pick are @yaks/trial's, in the space's Operator store, which
 *   answers `matchesPage(space, round)` live as a read of the person
 *   (yaks.app's operator-api.ts), so a pick made in the chat or another tab
 *   shows at once.
 * - `pickMatch{space, round, pair, chose, why}`: a pick in one of a round's
 *   pairs, `first`, `second` or `neither`. The page graph's door takes it to
 *   that store as the person and answers it with the round as it then
 *   stands.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query/core'
import type { Round, Tapped, Tapping } from '@yaks/trial/pick'
import type { VocabDoc } from '@yaks/vocab'
import operatorMatchesJson from './vocab/operator-matches.vocab.json' with {
  type: 'json',
}

export type { Round, Tapped, Tapping }

/** What the page shows: the rounds to pick in, or one round. */
export type Matches = { rounds: Round[] } | Tapping

/** A pick: the round, its pair, the side chosen, and why where said. */
export type Pick = {
  space: string
  round: string
  pair: number
  chose: string
  why?: string
}

let PAGE = '.matchesPage.space='

/** The line of the Matches page in the space `space`: its rounds, or with
 * `round` that round. */
export let matchesPage = (space: string, round = ''): string =>
  line`.matchesPage.space=${space}&.matchesPage.round=${round}`

/** The space and round a `matchesPage` line names, or undefined for another
 * line. */
export let matchesAsked = (
  text: string,
): { space: string; round: string } | undefined => {
  if (!text.startsWith(PAGE)) return undefined
  let m =
    /^\.matchesPage\.space=("(?:[^"\\]|\\.)*"|[^&]*)&\.matchesPage\.round=("(?:[^"\\]|\\.)*"|.*)$/
      .exec(text)
  if (!m) return undefined
  let bare = (v: string) =>
    v.startsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v
  let asked = { space: bare(m[1]), round: bare(m[2]) }
  return matchesPage(asked.space, asked.round) == text ? asked : undefined
}

export let matchesWords: VocabDoc = operatorMatchesJson as VocabDoc

/** The Matches page of `space` as `round` asks it (empty for its rounds),
 * as a row. */
export let matchesRow = (
  space: string,
  round: string,
  read: Matches,
): Bundle => ({
  entity: { eid: derivedEid(`matchesPage|${space}|${round}`) },
  matchesPage: { ...read, space, round },
})

/** What the page is drawn from, if `rows` hold it. */
export let matchesOf = (rows: Bundle[]): Matches | undefined => {
  let row = rows.find((r) => r.matchesPage)?.matchesPage as
    | (Matches & { space: string })
    | undefined
  if (!row) return undefined
  let { space: _, ...read } = row
  if ('rounds' in read) return { rounds: read.rounds }
  return read as Tapping
}

/** The file the side `eid` is, among those the page draws: the pair to pick
 * in, and each side already placed. */
export let sideFile = (
  read: Matches | undefined,
  eid: string | null,
): { address: string; media_type: string } | undefined => {
  if (!read || 'rounds' in read) return undefined
  let sides: Tapped[] = [
    ...read.card ? [read.card.first, read.card.second] : [],
    ...read.places.map((p) => p.shown),
  ]
  let file = sides.find((s) => s.entity.eid == eid)?.artifact as
    | { address?: string; media_type?: string }
    | undefined
  return file?.address
    ? { address: file.address, media_type: String(file.media_type ?? '') }
    : undefined
}

/** The pick `bundles` write, when they are one, else undefined. */
export let pickOf = (bundles: Bundle[]): Pick | undefined => {
  let [b, ...rest] = bundles
  let pick = b?.pickMatch as Pick | undefined
  if (rest.length || !pick?.space || !pick.round) return undefined
  return pick
}
