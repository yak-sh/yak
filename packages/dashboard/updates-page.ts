/**
 * The Updates pages, one space's and every space's: each a column, its search
 * and its tabs, drawn from the rows a host read. A host puts the column in its
 * frame and keeps it current (./updates-view.ts).
 */

import { createElement as h, Fragment, type ReactNode } from 'react'
import type { UpdateFilter } from './update-rows.ts'
import {
  type Apps,
  type Cards,
  cardsView,
  type Placed,
  type Spot,
  spotOf,
  updatesAt,
  updatesControls,
  type UpdatesView,
} from './updates-view.ts'

/** A page of Updates: the person reading it, the space whose frame it is in,
 * the host's cards and the address its pictures are under. */
export type Page = {
  cards: Cards
  apex: string
  person: string
  space: Spot
  /** The host's class for the column, beside `Updates`. */
  column?: string
}

/** What a page puts in a host's frame. */
export type Column = { tabs: ReactNode; search: ReactNode; main: ReactNode }

/** The apps of a space, which its cards name. */
export type Shelf = (space: Spot) => Apps

let none: Shelf = () => []

let columned = (
  { person, space, column }: Page,
  base: string,
  content: ReactNode,
  filter?: UpdateFilter,
): Column => ({
  ...updatesControls(base, filter),
  main: h(
    'div',
    {
      className: column ? `${column} Updates` : 'Updates',
      'data-inbox-actions': '',
      'data-inbox-scope': person,
      'data-inbox-home': space.slug,
    },
    content,
  ),
})

// Whether a list shows history (a search, the archive, the snoozed) rather
// than the inbox.
let history = ({ q, archived, snoozed }: UpdateFilter = {}) =>
  !!(q || archived || snoozed)

/** A snapshot of the archive or search results. Actions return `here`, so the
 * list is read again after a write. */
let historyList = (
  { cards, apex }: Page,
  updates: Placed[],
  apps: Shelf,
  view: Pick<UpdatesView, 'back' | 'here' | 'filter'>,
) =>
  h(
    'div',
    { className: 'Update_List' },
    cardsView(
      cards,
      { person: '', spaces: [], apex, ...view },
      updates,
      apps,
    ),
  )

/** Said where the archive could not be read, naming the space that did not
 * answer where one of several did not. */
export let archiveUnavailable = (space?: Spot): ReactNode =>
  h(
    'p',
    { className: 'Note', role: 'status', 'data-updates-unavailable': '' },
    `Archived updates${
      space ? ` from ${space.operator} in ${space.title || space.slug}` : ''
    } could not be loaded. Reload to try again.`,
  )

// The cards of `updates` in `spaces`, as a view the browser draws again from
// the page graph, carrying the rows (`carried`) the page graph starts with
// until its watches answer. `back` is the page of every space's Updates.
// Where `drawn` is false the browser draws them all, and the server none.
let list = (
  { cards, apex, person }: Page,
  spaces: Spot[],
  updates: Placed[],
  apps: Shelf,
  { back, drawn = true, carried }: {
    back?: string
    drawn?: boolean
    carried?: string
  },
) => {
  let view: UpdatesView = {
    person,
    spaces: spaces.map(spotOf),
    apex,
    ...back ? { back } : {},
  }
  return h(
    'div',
    {
      className: 'Update_List',
      'data-view': 'updates',
      'data-updates-view': JSON.stringify(view),
    },
    drawn ? cardsView(cards, view, updates, apps) : null,
    carried
      ? h('script', {
        type: 'application/json',
        'data-page-graph': '',
        dangerouslySetInnerHTML: { __html: carried },
      })
      : null,
  )
}

let about = ({ operator }: Spot) =>
  h(
    'p',
    { className: 'Note Update_About' },
    `${operator} posts app activity and requests that need your attention in Updates. Ask about an update to open the related chat.`,
  )

let allAbout = h(
  'p',
  { className: 'Note Update_About' },
  'Updates and requests from the Operators of all your spaces. Ask about an update to open the related chat.',
)

/** A space's Updates at `base`: the day, the person's lists that wait on them,
 * then what needs them and what happened. With no `updates` the browser draws
 * the cards. A `filter` shows its history instead, or says the archive could
 * not be read where it was `missed`. */
export let updatesPage = (
  page: Page,
  { base, filter, updates, missed, apps = none, day, lists, carried }: {
    base: string
    filter?: UpdateFilter
    updates?: Placed[]
    missed?: boolean
    apps?: Shelf
    day?: ReactNode
    lists?: ReactNode
    carried?: string
  },
): Column =>
  columned(
    page,
    base,
    history(filter)
      ? missed ? archiveUnavailable() : historyList(page, updates ?? [], apps, {
        here: updatesAt(base, filter),
        filter,
      })
      : h(
        Fragment,
        null,
        about(page.space),
        day,
        lists,
        list(page, [page.space], updates ?? [], apps, {
          drawn: updates != null,
          carried,
        }),
      ),
    filter,
  )

/** Every space's Updates at `base`. The cards are `slot`, where the host
 * streams them in (`allUpdatesCards`); without it the browser draws those of
 * `spaces`, on a page opened at another of its views. `back` is the page of
 * every space's Updates. */
export let allUpdatesPage = (
  page: Page,
  { base, filter, slot, spaces = [], back }: {
    base: string
    filter?: UpdateFilter
    slot?: ReactNode
    spaces?: Spot[]
    back: string
  },
): Column =>
  columned(
    page,
    base,
    [
      history(filter) ? null : h(Fragment, { key: 'about' }, allAbout),
      h(
        Fragment,
        { key: 'cards' },
        slot ?? list(page, spaces, [], none, { back, drawn: false }),
      ),
    ],
    filter,
  )

/** The cards of every space's Updates together, newest first with what needs
 * the person ahead: each names the space and Operator it came from, acts as it
 * does on that space's page, and comes back to `back`, or to `here` of a
 * history. A space whose Operator did not answer (`missed`) says so. */
export let allUpdatesCards = (
  page: Page,
  { spaces, updates, apps, missed = [], back, filtered, carried }: {
    spaces: Spot[]
    updates: Placed[]
    apps: Shelf
    missed?: Spot[]
    back: string
    filtered?: { here: string; filter: UpdateFilter }
    carried?: string
  },
): ReactNode => {
  let archived = filtered?.filter.archived
  return h(
    Fragment,
    null,
    missed.map((space) =>
      h(
        Fragment,
        { key: space.eid },
        archived ? archiveUnavailable(space) : h(
          'p',
          { className: 'Note' },
          `${space.operator} in ${
            space.title || space.slug
          } could not be reached just now. Open this page again to try.`,
        ),
      )
    ),
    filtered
      ? archived && missed.length && !updates.length
        ? null
        : historyList(page, updates, apps, { back, ...filtered })
      : list(page, spaces, updates, apps, { back, carried }),
  )
}
