## App navigation

Use `router()` from `./api/client.js` for an app's views. Give each view an
app-relative path and put it in the link's `href`. Mark links that open a view
in the current document with `data-route`. Use ordinary links for other pages,
files, and sites.

```html
<nav>
  <a data-route href="./">Overview</a>
  <a data-route href="./photos">Photos</a>
</nav>
<main id="view"></main>
<script type="module">
import { router } from './api/client.js'

let app = router()
let view = document.querySelector('#view')
app.start(({ path }) => {
  view.textContent = path === 'photos' ? 'Photos' : 'Overview'
})
</script>
```

`start(draw)` draws the initial URL and redraws when the URL changes. The
callback receives `{path, search, hash}`. `path` is an encoded relative path
with no leading slash, `search` is a `URLSearchParams`, and `hash` is the
remaining fragment. `start` returns a function that stops listening.
`app.href('photos')` gives a link under the current mount, including in an
installed copy or preview. A control can call `app.go('photos')`. It pushes a
history entry and starts the view at the top. Pass `{keepScroll: true}` for a
change within a view that should keep its position. Back and Forward restore the
view and its scroll position. If an element scrolls instead of the window, pass
`{scroll: () => element}` to `router()`. A draw callback that loads data can
return a promise so restoration waits until it has drawn.

When moving an app from hash URLs, pass a `legacy(fragment)` option that returns
the new path for a known old fragment or `undefined` for a document anchor. For
example,
`router({legacy: fragment => fragment === 'photos' ?
'photos' : undefined})`
opens `#photos` at `/photos` under the app. A legacy redirect replaces the
current entry. A control can also pass `{replace: true}` to `go` when a URL
changes without creating a new step in navigation, such as when a saved record
gets its permanent address.

Choose paths without file extensions. The host serves the app's `index.html` for
these paths using the rules below, so opening or reloading a view works.
