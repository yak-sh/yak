/**
 * A person's Updates and the rows a page draws their cards from:
 * `updateCard{space, rank, update}`, one per update and space, which a host
 * answers as a live read of the person. A page graph watches them, so a card
 * shows as it is written and changes as it is answered. The page lists them
 * with what needs the person first, then the newest.
 *
 * A row's eid is derived from the person and the update, so two people's
 * rows never meet and an update keeps its row as it changes.
 *
 * A host with cards of its own extends `Update` and names the words that hold
 * them (`rowsOf`, `updatesIn`).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { prepare } from '@yaks/fts/terms'
import { derivedEid } from '@yaks/graph/identity'
import type { Choice } from '@yaks/task'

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
  /** The connection or integration an approval acts on, as its call named
   * it, for the page of that connection to ask it too. */
  names?: string
  /** The doc it points to, which the Operator made off the chat, such as a
   * call's notes. */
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
  choices?: Choice[]
  recommended?: string
  /** It is a task that waits on them. */
  task?: boolean
  /** When what waits on them is due. */
  deadline?: string
  /** The names of the open tasks that wait on it. */
  blocks?: string[]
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

/** The most Updates a page draws, the first of them in `newsOrder`: every
 * space's together drew each one's 50, 435 KB for 200 cards across 13
 * spaces, and its server's render grew with them (T-3422). Search finds the
 * rest. */
export let SHOWN = 50

/** Where an update's card is on its page, for a link to it. */
export let updateAnchor = (eid: string): string => `u-${eid}`

let CARDS = '.updateCard.space='

/** The person's Updates in the space `eid`. */
export let updateCards = (eid: string): string => CARDS + eid

/** The space an `updateCards` line asks about, or undefined for another
 * line. */
export let cardsSpace = (line: string): string | undefined =>
  line.startsWith(CARDS) ? line.slice(CARDS.length) : undefined

type Held<U> = { space: string; rank: number; update: U }

/** The rows of the word `word` that hold `person`'s updates in the space
 * `space`, in the order given. */
export let rowsOf =
  (word: string) =>
  <U extends Update>(person: string, space: string, updates: U[]): Bundle[] =>
    updates.map((update, rank) => ({
      entity: { eid: derivedEid(`${word}|${person}|${update.eid}`) },
      [word]: { space, rank, update },
    }))

/** `person`'s Updates in the space `space`, as rows in the order given. */
export let updateRows: <U extends Update>(
  person: string,
  space: string,
  updates: U[],
) => Bundle[] = rowsOf('updateCard')

/** The Updates in the space `space` that `rows` hold, in their page's order:
 * what needs the person first, then the newest. `also` names a host's other
 * words holding updates the same way. */
export let updatesIn = <U extends Update = Update>(
  rows: Bundle[],
  space: string,
  ...also: string[]
): U[] =>
  rows.flatMap((r) =>
    ['updateCard', ...also].flatMap((word) => {
      let held = r[word] as Held<U> | undefined
      return held?.space == space ? [held] : []
    })
  ).sort((a, b) => newsOrder(a.update, b.update) || a.rank - b.rank)
    .map((h) => h.update)

/** Within each search rank or in the inbox, what needs the person first,
 * then the newest. */
export let newsOrder = (
  a: Pick<Update, 'rank' | 'needs' | 'at'>,
  b: Pick<Update, 'rank' | 'needs' | 'at'>,
): number =>
  (a.rank ?? 0) - (b.rank ?? 0) ||
  +b.needs - +a.needs || b.at.localeCompare(a.at)
