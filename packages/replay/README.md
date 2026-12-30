# @yaks/replay

Session replay and heatmaps for a site's own pages, kept as the site's own data.
A page records what happens in it with rrweb, a site's door keeps each chunk as
a blob beside rows a list and a heatmap read, and a viewer plays a session back
and draws a page's clicks over a recorded snapshot of it.

## Terms

- A **page view** is one page as one tab showed it, from when it began to its
  latest event.
- A **session** is the page views of one browser tab, under a random id.
- A **chunk** (`Chunk`) is one page view's events since its last chunk, with
  what its rows say of it.
- The **gate** is the small script a page loads first, which decides whether the
  tab is recorded. The **recorder** is what it loads then.
- The **door** is the HTTP handler the recorder posts chunks to.
- The **viewer** plays page views back in a page of the site's.
- **rows** and **objects** are where the door keeps things: a query and an apply
  over a [graph](../graph/README.md#data-model), and a byte store
  ([@yaks/blob](../blob/README.md) `Objects`).

## Keeping and reading

`answer` is the door. It admits one chunk (`admit`), keeps its bytes and then
its rows (`keep`), and answers 204; what is not a chunk is refused with what is
wrong with it. A host asks first whether the post came from one of its own pages
and a person's browser.

```ts
import {
  answer,
  eventsOf,
  forget,
  heat,
  lasted,
  reached,
  recent,
  type Rows,
  session,
  sessionsOf,
} from '@yaks/replay'
import { replayDoc } from '@yaks/replay/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { memoryBucket } from '@yaks/blob/memory'
import { bucketObjects } from '@yaks/blob/object'
import { equal } from '@yaks/testing'

let vocab = loadVocab([replayDoc])
let g = graph({ vocab, storage: ram(vocab) })
let rows: Rows = { query: (q) => g.read(q), apply: (b) => g.apply(b) }
let objects = bucketObjects(memoryBucket().bucket)

let at = Date.parse('2026-12-04T12:00:00Z')
let chunk = {
  session: crypto.randomUUID(),
  view: crypto.randomUUID(),
  seq: 0,
  path: '/',
  at,
  width: 1280,
  height: 800,
  page: 3200,
  depth: 0.6,
  clicks: [{ n: 0, x: 640, y: 120 }],
  events: [{ timestamp: at + 9_000 }],
}
let post = (body: unknown) =>
  answer(
    new Request('https://a.test/api/replay', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { rows, objects },
    ['/admin'], // paths never recorded
  )
equal((await post(chunk)).status, 204)
equal((await post({ ...chunk, path: '/admin' })).status, 400)

let since = new Date(at - 1)
let [view] = await recent(rows, since)
equal(view.path, '/')
equal(await session(rows, chunk.session), [view])
let [tab] = sessionsOf([view])
equal(lasted(tab), 9_000)
let { views, spots } = await heat(rows, '/', since)
equal(spots.map((s) => [s.x, s.y]), [[640, 120]])
equal(reached(views).map((r) => r.of), [1, 1, 0, 0])
equal(await eventsOf(objects, view), chunk.events)

// 91 days later the page view, its clicks and its chunks go
equal(await forget({ rows, objects }, new Date(at + 91 * 86_400_000)), 1)
equal(await recent(rows, since), [])
```

## What is never recorded

- Anything a person types. Every input's value is masked, hidden inputs are left
  out, and text in anything editable is masked.
- Text outside `show`. A site names where text is shown as written (its public
  pages); everywhere else every character that is not a space is recorded as
  `*`, and so are the attributes that carry words or addresses (`title`,
  `aria-label`, `alt`, `href`, `src` and the like) and any long `data-`
  attribute (`scrub`).
- What `block` names, and anything marked `data-replay-block`: recorded as an
  empty box of its size.
- A browser that asks not to be followed (Do Not Track, Global Privacy Control),
  one a program drives (`navigator.webdriver`), a page shown in a frame, and a
  path in `skip`.
- Who it was. A session is a random id the tab keeps in its session storage
  until it closes, and no row names a person. The recorder's post carries the
  site's own cookies, which this package never reads: a host's door may read
  from them what brought the browser, and hands it to `answer`.
- The address of the page that linked here, past its site's name (`siteOf`).

The rules are pure functions (`@yaks/replay/privacy`):

```ts
import { declined, masking, scrubbed, skipped } from '@yaks/replay/privacy'
import { equal } from '@yaks/testing'

equal(masking()('Ada Lovelace', null), '*** ********')
equal(scrubbed('href', '/u/ada', false), '******')
equal(declined({ globalPrivacyControl: true }), true)
equal(skipped('/admin/replays', ['/admin']), true)
```

## On a page

The gate (`@yaks/replay/start`) is the only script a page loads up front, a few
hundred bytes:

```html
<script type="module" src="/start.js" data-yak-replay='{"to":"/api/replay",
  "record":"/record.js","rate":1,"show":"main.Public",
  "block":"[data-conversation]","skip":["/admin"]}'></script>
```

It samples a tab once at `rate` and, for a tab it records, loads the recorder
(`@yaks/replay/record`) once the page is idle. The recorder posts a gzipped
`Chunk` every ten seconds, two seconds after a page opens, and when the tab is
hidden. A page brought in place (@yaks/ui/navigate's `yak-page`) is a new page
view in the same session.

## Stored data

- `replay{view, session, path, at, until, width, height, page, depth, campaign,
  content, from, app}`
  is one page view: its path, when it began and its latest event, the window,
  the page's height and the furthest share of it that was on screen. Its eid is
  derived from `view` (`viewEid`). `campaign`, `content` and `app` are what the
  host said brought its browser (`answer`'s `brought`): a campaign, which of its
  links, and the app whose badge was followed. `from` is the other site that
  linked to the page, which the recorder says. They are written with a page
  view's first chunk.
- `replay_click{view, n, path, x, y, width, at}` is one click in it, at the
  page's coordinates. Deleting its page view deletes it.
- A page view's chunks are blobs at `replay/<session>/<view>/<seq>` (`keyOf`),
  each the gzipped chunk as it was sent.
- `forget_replays` is the effect a host's daily wake (`.sweep.kind=replays`)
  runs, where the host lends the bucket (`objects`): `forget` deletes page views
  that began more than 90 days before, with their clicks and chunks.

## Reading

`recent`, `session` and `heat` read page views and clicks; `broughtBy` finds the
sessions a campaign, one of its links, a site or a badge brought; `sessionsOf`
groups page views by tab and `lasted` says how long one ran; `reached` gives the
shares of views that saw each quarter of a page; `eventsOf` reads a page view's
events back from its chunks. The viewer (`@yaks/replay/view`) plays the events
at `data-replay-events` in each `[data-replay-player]` with rrweb-player, and in
each `[data-replay-heat]` draws the clicks in `data-replay-spots` over the
recording's first snapshot, as far from its middle as from the middle of the
window each was clicked in (`placed`). Both play the events without what their
sandboxed frame can't load or run (`inert`): handlers, autofocus, preload hints,
masked addresses and `content`, and the tab's own `blob:` URLs.
`@yaks/replay/assets` names the player's stylesheet.

```ts
import { placed, reached } from '@yaks/replay'
import { equal } from '@yaks/testing'

// a click 700 across a 1400 window, drawn on a 1200 snapshot
equal(placed({ x: 700, y: 40, width: 1400 }, 1200), { x: 600, y: 40 })
equal(reached([{ depth: 1 }, { depth: 0.5 }]).map((r) => r.of), [
  1,
  1,
  0.5,
  0.5,
])
```

## Exports

| export                 | what it holds                                                  |
| ---------------------- | -------------------------------------------------------------- |
| `@yaks/replay`         | the door (`answer`, `admit`, `keep`), the reading and `forget` |
| `@yaks/replay/start`   | the gate                                                       |
| `@yaks/replay/record`  | the recorder                                                   |
| `@yaks/replay/view`    | the viewer                                                     |
| `@yaks/replay/privacy` | what is never recorded                                         |
| `@yaks/replay/assets`  | `playerStyle`, the player's stylesheet                         |
| `@yaks/replay/vocab`   | `replayDoc`, `docs`                                            |
| `@yaks/replay/effects` | `forget_replays`                                               |

## Limits

The package serves no route, schedules nothing and authenticates nobody: the
host mounts the door, checks the sender, writes the daily wake and decides who
may watch.
