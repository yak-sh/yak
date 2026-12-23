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

## Exports

| subpath         | what it exports                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `./Sidebar`     | `Sidebar`, the sidebar of a signed-in app, and its props type                                                                                                             |
| `./ui`          | the kit holding `Sidebar` with its stylesheet (`Sidebar.css`) and specimens                                                                                               |
| `./places`      | `Item`, `Picture`, `Section`, `Across`, `Counts`; `link`, `section`, `acrossBadge`, `countOf`                                                                             |
| `./update-rows` | `Update`, `Place`, `Shown`, `UpdateFilter`; `updateRows`, `updatesIn`, `rowsOf`, `updateCards`, `cardsSpace`, `updateFilter`, `updateSearch`, `updateAnchor`, `newsOrder` |
| `./vocab`       | `updateWords`, `docs`, `description`: `updateCard{space, rank, update}`                                                                                                   |

It draws with [@yaks/ui](../ui) parts and [@yaks/ux](../ux) menus. It makes no
request and knows no host: the host says what the places are, hands `Sidebar`
its brand and where folding posts, and keeps them current. A host with cascade
layers puts `Sidebar.css` above its kit's parts.
