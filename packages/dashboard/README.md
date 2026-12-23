# @yaks/dashboard

The signed-in app around a person's work: the places an app offers in its
sidebar, and the Updates that wait on them.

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

## Exports

| subpath                  | what it exports                                                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `./Sidebar`              | `Sidebar`, the sidebar of a signed-in app, and its props type                                                                                                                                      |
| `./ui`                   | `kits`: `Sidebar` and an Update's card, with their stylesheets (`Sidebar.css`, `Update.css`) and specimens                                                                                         |
| `./updates-page`         | `updatesPage`, `allUpdatesPage`, `allUpdatesCards`, `archiveUnavailable`: the Updates pages as a column, its search and its tabs, over the rows a host read; `Page`, `Column`, `Shelf`             |
| `./updates-view`         | `card`, `cardsView`, `updateActions`, `updatesControls`, `updatesAt`, `updateResultAt`, `placedIn`, `answerBox`, `cardKind`; `Cards`, `Paths`, `UpdateKind`, `At`, `Spot`, `Placed`, `UpdatesView` |
| `./views`                | `views`: the card kinds every host has, a notice, a question with its choices and a task                                                                                                           |
| `./updates-list-browser` | `bindUpdates`, `keepUpdates`: the cards drawn again from a page graph; `Redrawing`, `Hidden`, `VIEW`, `AHEAD`                                                                                      |
| `./updates-browser`      | `bindCardActions`: the cards' actions, taken in a page graph                                                                                                                                       |
| `./places`               | `Item`, `Picture`, `Section`, `Across`, `Counts`; `link`, `section`, `acrossBadge`, `countOf`                                                                                                      |
| `./update-rows`          | `Update`, `Place`, `Shown`, `UpdateFilter`; `updateRows`, `updatesIn`, `rowsOf`, `updateCards`, `cardsSpace`, `updateFilter`, `updateSearch`, `updateAnchor`, `newsOrder`                          |
| `./vocab`                | `updateWords`, `docs`, `description`: `updateCard{space, rank, update}`                                                                                                                            |

It draws with [@yaks/ui](../ui) parts and [@yaks/ux](../ux) menus, and a card's
forms are taken by [@yaks/inbox](../inbox)'s actions. It makes no request and
knows no host. A card offers to snooze or dismiss unless its host says nothing
takes that (`aside`). The host says what the places are, hands `Sidebar` its
brand and where folding posts, says where a card leads, and hands the browser
modules the page graph (@yaks/client) that keeps the cards current. A host with
cascade layers puts `Sidebar.css` above its kit's parts.
