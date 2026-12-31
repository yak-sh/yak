## Page URLs and 404 handling

Every HTML file is a page, at the URL a static host would give it:

    index.html          /<app>/
    about.html          /<app>/about
    docs/index.html     /<app>/docs/ (and /<app>/docs is sent there)
    404.html            any missing page, answered 404

Link to the page's URL without `.html` by default, for example `href="about"`
from the app's front page. Old links such as `/<app>/about.html` permanently
redirect to `/<app>/about`. Keep `.html` on source filenames. Use clean URLs in
sitemaps, canonical and Open Graph tags, and links to translations.

An existing file at the clean address takes precedence. To keep an ordinary
page's `.html` address as well, list its exact path in `wrangler.jsonc` using
`{"assets":{"html_redirect_exclude":["/receipt.html"]}}`. Paths start at the app
root, including when the app is mounted under a space or preview.

A path with no file behind it and no extension, `/<app>/recipes/42`, is a route:
without a `404.html` the app's `index.html` answers it, so a page that renders
its own routes opens at that URL. A path that repeats itself, a segment twice in
a row or a pair of segments twice (`/recipes/new/recipes/new`), is no route: it
answers the root's `404.html`, or a plain 404, in every mode. A missing
stylesheet, script or picture is a 404, never a page.

**Clean addresses.** An address is something people read, share and type, so
every page's address is made of words: `/events/buy-a-brick`, never
`/events/5668194f-7d69-48a2-bc7c-756c46c8c9e5`. An eid never goes in a URL. Give
each row that has its own page a slug made from its title, stored on the row,
unique within the app, and kept when the title changes, so a link someone
already shared keeps working. When an app that put eids in its addresses moves
to slugs, the old addresses keep working: the page that is opened at
`/events/<eid>` finds the row and replaces the address with its slug
(`location.replace`), or a worker answers it with a 301.

**Choosing the response for a missing page.** A `wrangler.jsonc` beside
`index.html` sets it, with Cloudflare's own key, `assets.not_found_handling`:

    { "assets": { "not_found_handling": "single-page-application" } }

- `"single-page-application"`: a route answers `index.html` with 200, even when
  a `404.html` exists.
- `"404-page"`: the nearest `404.html` answers 404, looking in the missing
  page's folder and then each folder above it; with none, a plain 404.
- `"none"`: a plain 404.

When it is unset, the default above applies: the root's `404.html`, else
`index.html` for a route. An app whose config declares its worker's routes
(`assets.run_worker_first`, [Backend Code](../code/SKILL.md)) has no other
routes: unset, a missing page answers as `"404-page"` does. A missing file with
an extension is a 404 in every mode.

**Redirects.** A `_redirects` file beside `index.html`, in Cloudflare's own
format, sends a page's old address to its new one. Each line is a rule,
`source destination [status]`; the first that matches wins, and `#` starts a
comment.

    /calendar        /happening       301
    /sermons/*       /sermons/:splat

A source is a path of the app, with `:name` for one segment and a final `*` for
the rest; a trailing slash makes no difference. A destination is a path of the
app, which holds at whatever address the app is served, or an https address;
`:name` and `:splat` in it are what the source caught. The status is 301, 302
(the default), 303, 307 or 308. The visitor's query goes on to a destination
that has none. A rule is on the path alone, never the query. Only a page's
address is redirected, never a file's, and `_redirects` itself is not served.

Each page resolves its relative URLs from its own folder, as anywhere on the
web: `docs/index.html` names `../style.css`, and reaches the client at
`../api/client.js`.

**Serving a folder.** A `wrangler.jsonc` beside `index.html` can name a folder
of the app to serve at the app's URLs, with Cloudflare's own key:

    { "assets": { "directory": "dist" } }

Then `dist/index.html` is `/<app>/`, and nothing outside `dist/` is on the web.
This lets a build's output sit beside the source that made it. Backend Code
shows a build going from the sandbox to the app's URL:
<https://yaks.app/docs/code.md>. `app_deploy` refuses a folder with no files in
it.
