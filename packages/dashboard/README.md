# @yaks/dashboard

The signed-in app around a person's work: the places an app offers in its
sidebar, the Updates that wait on them, and yaks.app's
[signed-in pages](#the-signed-in-pages).

## Terms

- A **line** (`Item`) is one link of a sidebar, or a button posting a form: its
  address, icon, name and how many things wait there.
- A **section** (`Section`) is a list of lines, with the heading over them where
  it has one.
- An **Updates badge** (`Across`) counts what waits on a person in one space, or
  in all their spaces.
- An **Update** (`Update`) is one thing for a person to read or answer. A
  space's Updates are held as `updateCard{space, rank, update}` rows, one each,
  which a page graph watches (`updateCards(space)`).
- A **card** draws one Update. A **card kind** (`UpdateKind`) is a @yaks/render
  registration saying what the cards of some Updates say and offer (`cardKind`).
- **Paths** (`Paths`) say where a space's Updates page, its conversation and one
  of its entities are. The host hands them in, with its card kinds (`Cards`).

## Example

```ts
import { section } from '@yaks/dashboard/places'
import { equal } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

let drawn = renderToStaticMarkup(section({
  id: 'lists',
  label: 'Lists',
  heading: true,
  items: [],
  empty: 'None yet.',
}, false))
equal(drawn.includes('None yet.'), true)
```

A page draws the rows with what needs the person first, then the newest:

```ts
import { updateRows, updatesIn } from '@yaks/dashboard/update-rows'
import { equal } from '@yaks/testing'

let update = { eid: 'a', at: '2026-01-01', unread: true, dismissed: false }
let rows = updateRows('ada', 'oak', [
  { ...update, needs: false, words: 'Built.' },
  { ...update, eid: 'b', needs: true, words: 'Which color?' },
])
equal(updatesIn(rows, 'oak').map((u) => u.words), ['Which color?', 'Built.'])
```

A host draws cards with this package's kinds, or registers its own ahead of
them:

```ts
import { card } from '@yaks/dashboard/updates-view'
import { views } from '@yaks/dashboard/views'
import { equal } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'

let drawn = renderToStaticMarkup(card({
  kinds: views,
  paths: {
    updates: (space) => `/${space}/updates`,
    chat: (space) => `/${space}`,
    entity: (space, eid) => `/${space}/tasks?item=${eid}`,
  },
  space: { eid: 'oak', slug: 'oak', operator: 'Elihu' },
  apex: 'example.com',
}, {
  eid: 'a',
  at: '2026-01-01T00:00:00Z',
  needs: true,
  unread: false,
  dismissed: false,
  words: 'Which color?',
  choices: [{ label: 'Blue', description: 'Like the sign.' }],
}, []))
equal(drawn.includes('Like the sign.'), true)
```

## The signed-in pages

The pages yaks.app draws around a person's work. Each name is
`@yaks/dashboard/<name>`. A page is split by what runs where: a module for the
rows it is drawn from, a `-view` module that draws them and a `-browser` module
that runs it in the browser.

- Account: `account-rows`, the rows the signed-in person's own pages draw from,
  and `agents`, the agents they connected.
- Around the pages: `frame` (`frame`, the side, bar and panes every signed-in
  page stands in, and `deskFrame`, a Manage page's; the host hands in what
  stands at the window's `corner`), `page-feedback` (what a page says of a write
  beside its control), `admin-nav` (the admin's page addresses), `space-switch`
  (the same page in another space), `sidecar-address`, `friend-message-view`,
  `turn-carry` and `local-time`.
- Visits: `visit-counts`, the counts' rows and query lines.
- Space pages: `dashboard` (with `-view` and `-browser`), `space-apps` (the
  same), `space-pages` (the same, for Settings and Domains, and the rows of
  Trash, which @yaks/directory draws), `space-page` (Settings, Domains and Apps
  as the server sends them), `drawn-view` (a page sent with the rows it was
  drawn from), `space-index` (a space's front door), `space-home` (its Dashboard
  at its own address, for a home screen) and `way-home` (the way back there from
  an app), `confirm-kind`, and `number-login`, an owner's softphone sign-in.
- Updates: `update-cards` (yaks.app's own cards and where cards lead, over
  `./updates-view`), `offer-rows` (the offers the directory holds for a person),
  `updates-across` (a person's Updates read and answered across their spaces,
  through a `Desk` the host hands in), `updates-read`, `updates-act`,
  `updates-day` (with `-browser`), `update-waiting`.
- Sidebar and the panes beside an app: `side-rows`, `side-parts`, `side-tree`,
  `side-browser`, `app-window-view`.
- Site search: `jump`, `jump-browser`, `jump-docs`, `jump-listings`,
  `jump-pages`, `jump-updates`, `directory-jump`.
- Page frame and parts: `site-header`, `site-nav`, `page-parts`, `page-graph`,
  `page-presentation`, `person-presence-view`, `open-invite`, `app-tile`,
  `app-link`, `app-actions`, `icons`, `monogram`, `opening`, `dates`,
  `dates-browser`, `stamps`, `pages.css`.
- QR codes: `qr` (`qr(text, label)` draws inline SVG, which the store's client
  re-exports for app pages; `qrPng` draws the PNG a letter shows).

### Space pages

A space page watches a query line, and its host answers with rows built from
what it read. `space-apps` does this for the Apps page and `visit-counts` for
Visits:

```ts
import { listedOf, listedRows, spaceApps } from '@yaks/dashboard/space-apps'
import { countRows, countsOf, visitCounts } from './visit-counts.ts'
import { equal } from '@yaks/testing'

equal(spaceApps('s1'), '.spaceApp.space=s1')
let apps = [{ eid: 'a1', slug: 'recipes', title: 'Recipes', source: null }]
let rows = listedRows('p1', 's1', apps)
equal(listedOf(rows, 's1'), apps)

equal(visitCounts('s1'), '.visitCount.space=s1&.visitCount.bots=false')
// null: the platform cannot count this space's visits
equal(countsOf(countRows('s1', null), 's1'), null)
```

### Site search

`jump-pages` lists the pages a person can jump to, from the spaces their sidebar
offers. `jump` (`searchResponse`) answers a search request with those pages and
with what its host reads from the directory, listings, connections, Operators
and updates.

```ts
import { pageDestinations } from '@yaks/dashboard/jump-pages'
import { searchResponse } from '@yaks/dashboard/jump'
import { equal, ok } from '@yaks/testing'

let ada = {
  slug: 'ada',
  title: 'Garden',
  owner: true,
  own: true,
  operator: 'Ash',
}
let pages = () =>
  pageDestinations({
    signedIn: true,
    admin: false,
    shops: false,
    spaces: [ada],
  })
equal(pages().find((p) => p.title == 'Ash')?.href, '/ada/operator')

// a signed-out visitor: no reader, so only what the host names
let answer = await searchResponse(new URLSearchParams({ source: 'pages' }), {
  pages: () => [{ title: 'Docs', href: '/docs', group: 'Page' }],
  listings: () => Promise.resolve([]),
  report: () => {},
})
ok(answer.ok)
equal((await answer.json())[0].href, '/docs')
```

## Exports

| subpath                  | what it exports                                                                                                                                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `./Sidebar`              | `Sidebar`, the sidebar of a signed-in app, and its props type                                                                                                                                                     |
| `./ui`                   | `kits`: `Sidebar` and an Update's card, with their stylesheets (`Sidebar.css`, `Update.css`) and specimens                                                                                                        |
| `./updates-page`         | `updatesPage`, `allUpdatesPage`, `allUpdatesCards`, `archiveUnavailable`: the Updates pages as a column, its search and its tabs, over the rows a host read; `Page`, `Column`, `Shelf`                            |
| `./updates-view`         | `card`, `cardsView`, `updateActions`, `menuActions`, `updatesControls`, `updatesAt`, `updateResultAt`, `placedIn`, `answerBox`, `cardKind`; `Cards`, `Paths`, `UpdateKind`, `At`, `Spot`, `Placed`, `UpdatesView` |
| `./views`                | `views`: the card kinds every host has, a notice, a question with its choices and a task                                                                                                                          |
| `./updates-held`         | `holdUpdates`: several spaces' Updates watched together in a page graph, for any host to draw; `Lines`, `Held`                                                                                                    |
| `./live-card`            | `liveCard`: one card on a tree of its own, its actions taken, for a host that draws a list row by row; `Live`                                                                                                     |
| `./updates-list-browser` | `bindUpdates`, `keepUpdates`: the cards drawn again from a page graph; `Redrawing`, `Hidden`, `VIEW`, `AHEAD`                                                                                                     |
| `./updates-browser`      | `bindCardActions`: the cards' actions, taken in a page graph                                                                                                                                                      |
| `./places`               | `Item`, `Picture`, `Section`, `Across`, `Counts`; `link`, `section`, `acrossBadge`, `countOf`                                                                                                                     |
| `./update-rows`          | `Update`, `Place`, `Shown`, `UpdateFilter`; `updateRows`, `updatesIn`, `rowsOf`, `updateCards`, `cardsSpace`, `updateFilter`, `updateSearch`, `updateAnchor`, `newsOrder`                                         |
| `./vocab`                | `updateWords`, `docs`, `description`: `updateCard{space, rank, update}`                                                                                                                                           |

The signed-in pages take their names, addresses and directory row types from
[@yaks/platform](../platform/README.md), which does not import this package.
They import none of the packages above it: what a page reads of a space, an app
or the directory, its host lends it.

The sidebar and Updates modules below draw with [@yaks/ui](../ui) parts and
[@yaks/ux](../ux) menus, and a card's forms are taken by
[@yaks/inbox](../inbox)'s actions. It makes no request and knows no host. A card
offers to snooze or dismiss unless its host says nothing takes that (`aside`).
The host says what the places are, hands `Sidebar` its brand and where folding
posts, says where a card leads, and hands the browser modules the page graph
(@yaks/client) that keeps the cards current. A host with cascade layers puts
`Sidebar.css` above its kit's parts.
