# @yaks/browse

The graph browsing app: cards, boards, pages and editing in a browser and a
terminal. `/` is home: the owner drawn in the home page a configured package
offers, or the host's own list where none does. `/T-9` opens T-9's page, `?v=`
picks its view, and every card on screen is live: an edit anywhere reaches the
page over the socket. `?at=<transaction>` reads the entity as it was just after
that transaction (@yaks/inspect `Past`); each moment of its History opens one.
The id of a deleted entity opens what it held last, when and by whom it was
deleted, and its history; an id nothing ever carried is the not-found page.

## Terms

- An **entity** and its **components** are
  [@yaks/graph's](../graph/README.md#data-model), and a **view** is a
  [@yaks/render](../render/README.md) view.
- **Full** is the view that shows one entity whole.
- A **peek** is an entity shown over the page that linked to it.
- A **home page** is `{label, icon, view}`: `/` draws the owner in `view`, and
  the sidebar's first line is `label` wearing `icon`. In place of `view` it may
  give `updates(owner, io)`, and `/` draws those as @yaks/dashboard's Updates,
  saying `empty` where there are none (@yaks/project's: the open tasks and
  decisions assigned to the owner). A card offers to archive or snooze only
  where a package offers `aside` (@yaks/notify), and what is put away leaves the
  sidebar's count. Without a home page, or on a host that names no owner, `/`
  lists the host's home query (@yaks/web's `home` option) under the title Home,
  and nothing at `/` asks for more than that list.

`pinned(io)` is a hook answering `{eid, name, icon}` lines, asked as the sidebar
paints through the same `io` as the package's views.

A **place** is a line of the sidebar and the page it opens
(`{href, label, icon, page, needs}`). `needs` names the components that page
cannot be read without: a store may declare only some of a package's words, and
a place whose own are missing is left out there.

A page a package lists (`places`) says what a person adds to it as `page.makes`:
`{kind, name, href}`, a kind of the vocabulary, the word a person knows it by
where that differs, and the kind's own way to be made where it has one. The
page's title bar then offers New, which opens `href`, or the entity builder with
the kind and what the list filters on filled in. `makes`, a list beside
`places`, names kinds people make that no page lists. A search, a board and a
project's tasks offer the kind their query asks for, where a package says people
make it. A list of anything else, and a page that names no owner, offers none.

A **tab** is `{view, icon}`: a view offered on every entity it draws, ahead of
the app's own, so an entity it draws opens on it. A project's cockpit
(`Dashboard`) draws a cell for each tab that applies to the project: the project
in that view, with `limit` in its context.

A tab or a home page may say what **waits** there: `waiting(e, io)`, a hook
called as the place paints with the entity drawn and the same `io` as the
package's views, answering a count, or undefined while it is unknown. A count
above zero is worn as a badge on the tab, on the sidebar's home line and in the
cockpit cell's heading.

```ts
import { parse } from '@yaks/query'
import type { View } from '@yaks/inspect'
import { equal } from '@yaks/testing'

// A desk: each person's page of their own, offered as home and as a tab.
let desk: View = { view: 'Desk', match: parse('.person'), Render: () => null }
let inspectViews = [desk]
let home = { name: 'Desk', icon: 'lamp', view: 'Desk' }
let tabs = [{ view: 'Desk', icon: 'lamp', waiting: () => 3 }]
let icons = { lamp: [['circle', { cx: '12', cy: '12', r: '4' }]] }
equal([home.view, tabs[0].view, inspectViews[0].view], [
  'Desk',
  'Desk',
  'Desk',
])
equal(Object.keys(icons), ['lamp'])
```

## Limits

- `/web/app.js` is built with `deno bundle`, which Deno marks experimental. From
  a checkout it bundles the files under the workspace's config; installed from
  JSR it bundles the published main.tsx under `@yaks/cli/release`'s config, so
  the day a release publishes it finds the rest of that release.

## Exports

| export           | provides                                                       |
| ---------------- | -------------------------------------------------------------- |
| `.`              | vocabulary learning and graph address normalization            |
| `./hosting`      | the app's page mount, transport and storage declarations       |
| `./app`, `./web` | source assets contributed to a browser door                    |
| `./cli`          | `yak browse`, `yak inspect` and `yak open`, the terminal doors |
| `./main`         | browser entry served by the browser door                       |

`@yaks/browse` normalizes an address to the id it names (`addressId`) and learns
a host's vocabulary (`learn(docs, keywords)`, which the page calls with what
`/vocab` serves). `./hosting` answers where the page is mounted:

```ts
import { addressId } from '@yaks/browse'
import { box, hosting, pagePath } from '@yaks/browse/hosting'
import { equal } from '@yaks/testing'

equal(addressId('3b5bc70420'), '#3b5bc70420') // a short handle
equal(addressId('T-9'), 'T-9')
equal(hosting(), box) // nothing declared a mount
equal(pagePath('/T-9'), '/T-9')
```

The source URLs let a door bundle the app without importing its page state into
the server process:

```ts
import { entry, styles } from '@yaks/browse/app'
import { equal } from '@yaks/testing'
equal(entry.pathname.endsWith('/main.tsx'), true)
equal(styles.at(-1)!.pathname.endsWith('/styles.css'), true)
```
