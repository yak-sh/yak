# @yaks/dashboard

The places an app offers in its sidebar, and how they are drawn: links, sections
of them, and the badges counting what waits on a person.

## Terms

- A **line** (`Item`) is one link of a sidebar, or a button posting a form: its
  address, icon, name and how many things wait there.
- A **section** (`Section`) is a list of lines, with the heading over them where
  it has one.
- An **Updates badge** (`Across`) counts what waits on a person in one space, or
  in all their spaces.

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

## Exports

| subpath    | what it exports                                                                               |
| ---------- | --------------------------------------------------------------------------------------------- |
| `./places` | `Item`, `Picture`, `Section`, `Across`, `Counts`; `link`, `section`, `acrossBadge`, `countOf` |

It draws with [@yaks/ui](../ui) parts and [@yaks/ux](../ux) menus. It makes no
request and knows no host: the host says what the places are, styles them
(`Sidebar_*` classes) and keeps them current.
