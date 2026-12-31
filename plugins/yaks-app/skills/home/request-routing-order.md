## Request routing order

This applies to a request to `<space>.yaks.app<path>`, and to a request to a
custom domain, which goes through the same five steps whether the domain serves
the space or one app at its root (<https://yaks.app/docs/domains.md>). The first
step that answers handles the request:

1. **The platform's own paths.** Every app's store endpoints, `/<app>/api/…`,
   and the front page's, `/api/…`; every app's sign-in page,
   `/<app>/_yaks/signin`, and the front page's, `/_yaks/signin`, which is the
   space's own where it has no front page; `/_yaks/hooks/…`, where a service's
   webhooks arrive; `/<app>.git/…`, the address `git clone` uses;
   `POST /deploy`, a zip dropped on the space's page; and, on a
   `<space>.yaks.app` hostname, `/.well-known/…`, where nothing is served. The
   platform answers these and no app routes them.
2. **An app's slug**, which owns the first path segment. `/garden/…` goes to the
   garden app: its own `worker.js` first, if it has one, then its files. An
   address the app used to have redirects to it. The exception is a path the
   front page names in its `first` globs, which the front page's `worker.js`
   receives before the app does (see `first` below).
3. **The front page, for every path no app claims**, at the bare hostname: its
   `worker.js` first, if it has one, then its files. `/photo.png` serves its
   file and `/about` its page.
4. **The space's index at `/`**, the list of the space's apps the visitor may
   open, when the space has no front page, or when the front page answers `/`
   with a 404 because its worker passes and it has no `index.html`. A space that
   exists always answers `/` with a page, never a 404.
5. **Every other path is a missing page.** With no front page, a path no app
   claims is a 404. With a front page, a path its worker passes on and none of
   its files matches is answered the way any app answers an address with no
   file: by default its `404.html` with status 404, else its `index.html` for a
   route, and a 404 for a missing file with an extension ("Page URLs and 404
   handling", <https://yaks.app/docs/files.md>).

A worker passes a request on by returning 404, so it answers the routes it
handles and leaves the pages, stylesheets and images to the platform
(<https://yaks.app/docs/code.md>). The front page's worker is asked before its
files, so it receives every path in step 3, including the paths its files have,
unless its `wrangler.jsonc` declares its routes with `assets.run_worker_first`
(<https://yaks.app/docs/code.md>): then it is asked only about the paths those
globs cover, and every other path is its files' alone, so `/checkout` beside a
`checkout.html` serves that file without the worker seeing it. A path a `first`
glob names (below) reaches the worker whatever `run_worker_first` says.

`/login`, `/connect` and `/mcp` are the platform's at `yaks.app` itself. On a
space's hostname no app claims them, so the front page answers them (step 3),
and a `first` glob may not name them (see Reserved platform paths).

Remember step 2 when writing the front page: an app's slug takes precedence over
the front page at that path. A front page that wants a page at `/garden` has to
be in a space with no app called garden, or claim the path with `first`.
