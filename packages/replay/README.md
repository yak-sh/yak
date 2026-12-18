# @yaks/replay

Session replay and heatmaps for a site's own pages, kept as the site's own data.
A page records what happens in it with rrweb, a site's door keeps each chunk as
a blob beside rows a list and a heatmap read, and a viewer plays a session back
and draws a page's clicks over a recorded snapshot of it.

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
  until it closes; the recorder's post carries no cookie, and no row names a
  person.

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

- `replay{view, session, path, at, until, width, height, page, depth}` is one
  page view: its path, when it began and its latest event, the window, the
  page's height and the furthest share of it that was on screen. Its eid is
  derived from `view` (`viewEid`).
- `replay_click{view, n, path, x, y, width, at}` is one click in it, at the
  page's coordinates. Deleting its page view deletes it.
- A page view's chunks are blobs at `replay/<session>/<view>/<seq>` (`keyOf`),
  each the gzipped chunk as it was sent.
- `forget_replays` is the effect a host's daily wake (`.sweep.kind=replays`)
  runs: `forget` deletes page views that began more than 90 days before, with
  their clicks and chunks.

## The door

```ts
import { answer } from '@yaks/replay'

// rows: a store's query and apply; objects: a bucket (@yaks/blob `Objects`)
let door = (req: Request) => answer(req, { rows, objects }, ['/admin'])
```

`answer` admits one chunk (`admit`), keeps its bytes and then its rows (`keep`),
and answers 204; what is not a chunk is refused with what is wrong with it. A
host asks first whether the post came from one of its own pages and a person's
browser.

## Reading

`recent`, `session` and `heat` read page views and clicks; `sessionsOf` groups
page views by tab and `lasted` says how long one ran; `reached` gives the shares
of views that saw each quarter of a page; `eventsOf` reads a page view's events
back from its chunks. The viewer (`@yaks/replay/view`) plays the events at
`data-replay-events` in each `[data-replay-player]` with rrweb-player, and in
each `[data-replay-heat]` draws the clicks in `data-replay-spots` over the
recording's first snapshot, as far from its middle as from the middle of the
window each was clicked in (`placed`). Both play the events without what their
sandboxed frame can't load or run (`inert`): handlers, autofocus, preload hints,
masked addresses and `content`, and the tab's own `blob:` URLs.
`@yaks/replay/assets` names the player's stylesheet.
