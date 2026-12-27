/**
 * The Updates only yaks.app has, over @yaks/dashboard's: an app or domain
 * offered, a proposed app change, a friend request and a friend's unread
 * messages. The directory holds the offered ones as
 * `updateOffer{space, rank, update}` rows (side.ts), which the tab's page
 * graph watches beside the Operator's `updateCard` rows (@yaks/operator/page-graph-door).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { rowsOf, type Update as Card, updatesIn } from './update-rows.ts'
import type { VocabDoc } from '@yaks/vocab'
import type { FriendMessage } from './account-rows.ts'
import offerJson from './vocab/update.vocab.json' with { type: 'json' }

/** One item of a person's Updates on yaks.app. */
export type Update = Card & {
  transfer?: { editor: boolean; kind?: 'domain' }
  /** A proposed app change and the file text the reviewer can release. */
  proposal?: {
    files: { path: string; content: string }[]
    canPublish: boolean
    outcome?: string
  }
  /** A friend request or suggestion from this person (friends.ts). */
  friend?: { person: string; suggested: boolean }
  /** A friend's messages the person has not read, oldest first, as the
   * friend chat holds them (@yaks/dashboard/account-rows); in a search, those that
   * match. One no longer a friend can be read and not answered
   * (`readOnly`). */
  message?: {
    friend: string
    name: string
    said: (FriendMessage & { eid: string })[]
    readOnly?: true
  }
}

let OFFERS = '.updateOffer.space='

/** What the directory holds for the person in the space `eid`. */
export let updateOffers = (eid: string): string => OFFERS + eid

/** The space an `updateOffers` line asks about, or undefined for another
 * line. */
export let offersSpace = (line: string): string | undefined =>
  line.startsWith(OFFERS) ? line.slice(OFFERS.length) : undefined

export let offerWords: VocabDoc = offerJson as VocabDoc

/** What the directory holds for `person` in the space `space`, as rows. */
export let offerRows: (
  person: string,
  space: string,
  updates: Update[],
) => Bundle[] = rowsOf('updateOffer')

/** Every Update `rows` hold for the space `space`, the Operator's cards and
 * the directory's offers, in their page's order. */
export let spaceUpdates = (rows: Bundle[], space: string): Update[] =>
  updatesIn<Update>(rows, space, 'updateOffer')

export type UpdateCounts = { waiting: number; needs: number }
