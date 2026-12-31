## Fall-through to the app's files on 404

By default the worker handles ordinary page requests first. The platform serves
`/api/`,
[published files](../files/public-files-publish.md#public-files-publish) and the
[agent guides](../store/using-an-app-from-an-agent.md#using-an-app-from-an-agent)
at `/llms.txt?guide=1` and `/llms.json?guide=1` under the app's mount. The
platform never forwards an agent token to the worker.

**A 404 from the worker falls through to the app's files.**

    return new Response('not found', { status: 404 })   // → the files

So a worker handles the routes it names and nothing else. The worker does not
serve the app's `index.html`, stylesheets or images: answer 404 for any request
the worker does not handle and the platform serves the file, with the app's
`<base href>` written in, the error reporter injected, and the pretty-path
fallback still working.

For a page request with `Accept: text/markdown` or `Accept: application/json`,
the platform returns the agent guide when the worker returns HTML or a 404. A
worker's own JSON response passes through unchanged.

If a route must report "no such recipe", use a status that means that, because a
404 sends the caller to `index.html` instead. Use 400, or answer 200 with a body
that explains, or serve your own not-found page.

**Declaring the worker's routes.** A `wrangler.jsonc` beside `index.html` can
name the paths the worker is asked about, with Cloudflare's own key,
`assets.run_worker_first`: a list of paths of the app, where `*` matches any run
of characters, slashes included, and a path led by `!` is one the worker is not
asked about even where another matches it.

    { "assets": { "run_worker_first": ["/p/*", "/do/*", "!/p/static/*"] } }

Every other path is the app's files alone: the worker is not run for it, and a
public app's files are then answered from the edge cache, as an app with no
worker is. A page that names no route and no file answers the nearest
`404.html`, or a plain 404, instead of `index.html`, so a crawler that follows
relative links into addresses the app never made stops at the first one. Set
`assets.not_found_handling` to `"single-page-application"` as well to keep
answering `index.html` for those ([Files and Uploads](../files/SKILL.md), "Page
URLs and 404 handling"). Unset, or `true`, the worker handles every app route.
