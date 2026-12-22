/**
 * The rows a space's Updates page draws its cards from (D-475 step 4): each
 * of the person's Updates in the space from its Operator,
 * `updateCard{space, rank, update}`, which the space's Operator store answers
 * as a live read of the person (operator-api.ts), and what the directory
 * holds for them there, `updateOffer{…}` the same (an app or domain offered,
 * a friend request, a friend's unread messages), which the directory answers
 * (side.ts). The tab's page graph watches both through its door
 * (reach-door.ts), so a card shows as it is written and changes as it is
 * answered. The page lists them together, what needs the person first, then
 * the newest.
 *
 * A row's eid is derived from the person and the update, so two people's
 * rows never meet and an update keeps its row as it changes.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { prepare } from '@yaks/fts/terms'
import { derivedEid } from '@yaks/graph/identity'
import type { VocabDoc } from '@yaks/vocab'
import type { Choice } from '@yaks/task'
import type { FriendMessage } from './account-rows.ts'
import updateJson from './vocab/update.vocab.json' with { type: 'json' }

/** Where an update came from: its conversation, opened in the chat at the
 * entry it was written from. */
export type Place = { chat: string; entry?: string; seq?: number }

/** An entity a choice shows, with the components it is drawn by: an image
 * or file kept in the space (`artifact`), prose (`doc`), or neither, an app,
 * whose draft is drawn. */
export type Shown = {
  choice: string
  eid: string
  artifact?: { address: string; media_type: string }
  doc?: { title?: string; body?: string }
}

/** One item of a person's Updates, as their page draws it. */
export type Update = {
  eid: string
  /** Search relevance, retained when results from several spaces merge. */
  rank?: number
  /** It asks them something (Needs you). */
  needs: boolean
  at: string
  unread: boolean
  /** Its words: what happened, or the question. */
  words: string
  /** A notice's line naming the app and what happened. */
  subject?: string
  /** A preview of the person's original message, when this answers it. */
  quote?: string
  /** What it tells of: an app, the space, a task of the Operator's, or a
   * doc it made (`doc`). */
  about?: string
  /** The related Operator entity a reader can open over this update. */
  aboutKind?: 'task' | 'decision' | 'memory'
  /** The doc it points to, which the Operator made off the chat, such as a
   * call's notes (./operator-docs.ts). */
  doc?: { title: string; body: string }
  /** Where it came from: its conversation, opened in the chat at the entry
   * it was written from. */
  from?: Place
  /** They dismissed it, and nothing has happened on it since. */
  dismissed: boolean
  /** Until when they set it aside. */
  snoozed?: string
  /** Its snooze ran out. */
  resurfaced?: boolean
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
   * friend chat holds them (./account-rows.ts); in a search, those that
   * match. One no longer a friend can be read and not answered
   * (`readOnly`). */
  message?: {
    friend: string
    name: string
    said: (FriendMessage & { eid: string })[]
    readOnly?: true
  }
  choices?: Choice[]
  recommended?: string
  /** What its choices show, in the order they show it. */
  shown?: Shown[]
}

/** Search spans the inbox and archive. Without a query, show one of them. */
export type UpdateFilter = {
  q?: string
  archived?: boolean
  snoozed?: boolean
}

export let updateFilter = (params: URLSearchParams): UpdateFilter => {
  let q = params.get('q')?.trim()
  return q
    ? { q }
    : params.has('dismissed')
    ? { archived: true }
    : params.has('snoozed')
    ? { snoozed: true }
    : {}
}

type UpdateText = Pick<Update, 'subject' | 'words' | 'doc'>

/** Rank before limiting the cards in each space. */
export let updateSearch = (q: string): (u: UpdateText) => number => {
  let { rank } = prepare(q)
  return ({ subject, words, doc }) =>
    rank(subject, words, doc?.title, doc?.body)
}

/** Where an update's card is on its page, for a link to it. */
export let updateAnchor = (eid: string): string => `u-${eid}`

let CARDS = '.updateCard.space='
let OFFERS = '.updateOffer.space='

/** The person's Updates from the Operator of the space `eid`. */
export let updateCards = (eid: string): string => CARDS + eid

/** What the directory holds for the person in the space `eid`. */
export let updateOffers = (eid: string): string => OFFERS + eid

/** The space an `updateCards` line asks about, or undefined for another
 * line. */
export let cardsSpace = (line: string): string | undefined =>
  line.startsWith(CARDS) ? line.slice(CARDS.length) : undefined

/** The space an `updateOffers` line asks about, or undefined for another
 * line. */
export let offersSpace = (line: string): string | undefined =>
  line.startsWith(OFFERS) ? line.slice(OFFERS.length) : undefined

export let updateWords: VocabDoc = updateJson as VocabDoc

type Held = { space: string; rank: number; update: Update }
type From = 'updateCard' | 'updateOffer'

let rowsOf =
  (from: From) =>
  (person: string, space: string, updates: Update[]): Bundle[] =>
    updates.map((update, rank) => ({
      entity: { eid: derivedEid(`${from}|${person}|${update.eid}`) },
      [from]: { space, rank, update },
    }))

/** `person`'s Updates from the Operator of the space `space`, as rows in the
 * order it lists them. */
export let updateRows: (
  person: string,
  space: string,
  updates: Update[],
) => Bundle[] = rowsOf('updateCard')

/** What the directory holds for `person` in the space `space`, as rows. */
export let offerRows: (
  person: string,
  space: string,
  updates: Update[],
) => Bundle[] = rowsOf('updateOffer')

/** The Updates in the space `space` that `rows` hold, both kinds, in their
 * page's order: what needs the person first, then the newest. */
export let updatesIn = (rows: Bundle[], space: string): Update[] =>
  rows.flatMap((r) =>
    (['updateCard', 'updateOffer'] as From[]).flatMap((from) => {
      let held = r[from] as Held | undefined
      return held?.space == space ? [held] : []
    })
  ).sort((a, b) => newsOrder(a.update, b.update) || a.rank - b.rank)
    .map((h) => h.update)

/** The most Updates a page draws, the first of them in `newsOrder`: every
 * space's together drew each one's 50, 435 KB for 200 cards across 13
 * spaces, and its server's render grew with them (T-3422). Search finds the
 * rest. */
export let SHOWN = 50

/** Within each search rank or in the inbox, what needs the person first,
 * then the newest. */
export let newsOrder = (
  a: Pick<Update, 'rank' | 'needs' | 'at'>,
  b: Pick<Update, 'rank' | 'needs' | 'at'>,
): number =>
  (a.rank ?? 0) - (b.rank ?? 0) ||
  +b.needs - +a.needs || b.at.localeCompare(a.at)
