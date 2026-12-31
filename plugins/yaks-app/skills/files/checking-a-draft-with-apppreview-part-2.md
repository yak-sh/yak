### A preview that follows the draft

Leave the preview URL open, on a laptop or a TV, and each write to the draft
appears in the open preview as the draft changes, without calling `app_preview`
again:

- stylesheets, markup and copy update in place, keeping the page's scroll
  position, focus, open dialogs and typed values;
- script changes reload the preview and restore typed values. Modules marked
  `data-yak-hot` can run again in place;
- a change to `worker.js`, `vocab.json` or a seed file sets up the preview's
  worker or branch again first. A seed file applied again rewrites the rows it
  seeded rather than adding new ones;
- an `app_deploy` of the draft reloads the page to show what was released, which
  the link shows from then on.

A TV can follow the person instead of one app. It opens `yaks.app/tv` and shows
an eight-letter code; the person types it at `yaks.app/tv/pair` on their phone,
or reads it out for `screen_pair`. The paired TV then shows the draft they last
wrote to, moving to another when they write there, read-only: its page's writes
are refused and what it keeps stays in the page. Each write is said over it for
a few seconds as it lands ("Wrote styles.css"), and a deploy as "Released" and
the app's title. They unpair it at `yaks.app/tv/pair`, and the TV shows a new
code.

Before either, the page receives a cancelable **`yak-draft` event on `window`**.
Its `detail` is `{app, link, draft, files: [{path, sha, url, entries?}], at}`,
where `url` is the address the file serves at and `sha` is null for a deleted
file. When a saved compile plan names the file, `entries` lists the URLs of the
compiled page entries that import it. A deploy arrives with `draft` null and no
files. Call `event.preventDefault()` synchronously to take the write yourself,
for example by fetching the one module that changed. A page that took the write
and then cannot use it calls `event.reload()`, the reload it would have had,
keeping its scroll and typed fields. This happens only on the preview URL;
released pages keep the reload notice below.

An app on the `@yaks/` packages takes a write of its views in place, with no
reload. Put the page's renderers in a views module that exports `views`, a
`@yaks/render` registry; load it from `index.html` with its own
`<script type="module" src="views.ts"></script>`; and draw the page with `host`
from `@yaks/react/host` (`"@yaks/react": "platform"` in `package.json`), giving
it the root element, the views module's address and the page's client through
the `client` option. A write of the views module, or a dependency whose
`entries` name only that module, imports the updated module and draws it in the
same place: the client, its socket and the page graph stay open, and scroll,
focus and everything in the page graph are kept. A `vocab.json` write that only
adds components fetches `api/vocab.json` and extends the client's vocabulary in
place. A changed component shape, a dependency shared with another page entry,
or a module that fails to import or draw reloads the page as above.

Declare `react` and `react-dom` as npm dependencies. In the page entry
`main.tsx`, where `client` is the page's store client and `pageId` is the entity
to display:

```tsx ignore
import { host } from '@yaks/react/host'

await host({
  root: document.querySelector('main')!,
  views: new URL('./views.ts', import.meta.url),
  client,
  draw: (Entity) => <Entity eid={pageId} view='Page' />,
})
```

Preact apps use [@yaks/preact](https://jsr.io/@yaks/preact) and can import the
same kits.

A draft answers every `./api/` path the released app does, except the visitor
chat at `./api/operator/chat`. What it does stays with the draft:

- Draft writes, model replies and model builder outputs stay on the draft's
  branch. Models are charged to the space's budget. Draft effects do not send
  email, texts, notices or reviews to the Operator.
- Stored steps run on the branch, and a recorded call of one of the app's
  commands runs in the draft's worker and records its result there. A call or
  step waiting on a `wake` does not run in a draft.
- A recorded call in a draft only reads at a service the app has a connection
  to: a GET, a HEAD, or a call its integration lists as reading, such as a price
  quote. Any other call there, such as placing an order, answers 403.
- `./api/pay/checkout` and `./api/pay/give` price from the draft's rows and open
  a test checkout. Paying it writes no order in the live app. Where the platform
  has no sandbox account connected, they answer `409 test_only`.
- Reference photos a customer sends are kept apart from the live app's.
- `./api/fetch` reads through a connection, and refuses a call that is not a GET
  or HEAD.

Other calls a draft worker makes to external services still reach those
services.

Browser time is estimated at $0.09 per hour ($0.000025 per second), charged to
the space's monthly budget. Each reply reports its browser cost; compilation,
when needed, uses the ordinary compiler allowance. Opening an already prepared
URL does not run a Cloudflare browser or incur browser time.

`app_files(app, op: 'list')` lists their paths, each with the SHA-256 of its
bytes, then the live version and whether your draft differs from it, with the
version it opened on, the number `app_deploy` takes as `base`, and the app's
other open drafts.

**To read an existing app, use one call**: `app_files(app, op: 'read')` returns
every text file in it, each under its path and SHA-256, up to 64 KB in all, and
names the live version `app_deploy` takes as `base`. `paths: [...]` reads just
those files. The answer names each file it left out and why: not text, no such
file, or past the 64 KB. `paths` reads those in another call, and `path` reads
one whole, as its text alone.

Both `list` and a read of several files end with **what the newest releases
changed and why**: the `message` of each of the last three releases that wrote
one, whole. Read it before changing the app: it is how the agent or Operator
that released before you tells you what it did and what it was for.

**Every write reports what was stored**, so a file you wrote out by hand is
checked in the same call, before the app serves it:

    wrote index.html → https://yourname.yaks.app/recipes/index.html
      — 4213 bytes, sha256 9f2a…

A `.json` file is parsed as well, and the reply reports `parsed` — or reports
that it is not valid JSON, and where:
`NOT valid JSON — Expected ',' or '}' after
property value in JSON at position 45971`
gives the position of the error. That is a note in the reply, not a refusal: the
file is still stored.

**Copy a file the app already holds by its `sha`.** An entry in `files` can give
`sha` in place of `content`: the SHA-256 that `op: 'list'` or `op: 'history'`
shows. The file can be in any of the app's drafts, its live release or its
history. No bytes are sent, so a large picture moves between drafts, or to a new
path, in one small call:

    app_files(app, draft: '<id>', files: [{ path: 'hero.webp', sha: '9f2a…' }])

**`op: patch` edits one file in place** using `path`, `find`, and `replace`. By
default, the exact text in `find` must match once. If it matches several times,
the refusal gives the count and match locations. Add surrounding text to `find`
to select one match, or set `all: true` to replace every non-overlapping match.
An empty `replace` removes the text.

**Many edits are one patch call.** `edits` takes a list of
`{path, find,
replace}`, across any of the app's files, in place of `path`,
`find` and `replace` at the top level. Each entry may set `all: true`. Edits
apply in order, so a later edit must match the text left by earlier edits. If
any edit fails, the refusal names it and the batch writes nothing. The reply
gives the starting line of each edit's first match.

    app_files(app, op: 'patch', edits: [
      { path: 'style.css', find: 'color: #333', replace: 'color: #222' },
      { path: 'index.html', find: '<h1>Old</h1>', replace: '<h1>New</h1>' },
    ])

**`op: fetch` writes a URL's body to a path** — `path` and `url`, https only.
Use it to vendor a third-party library into the app instead of writing it out by
hand:

    app_files(app, op: 'fetch', path: 'chess.js',
              url: 'https://cdnjs.cloudflare.com/…/chess.min.js')
    → fetched … → https://yourname.yaks.app/chess/chess.js — 15234 bytes,
      sha256 3c1f…, text/javascript, integrity sha256-PB8…=

The `integrity` is the same digest in the format a `<script integrity>`
attribute expects, so a page that keeps loading the file from a CDN can pin it
to the bytes this fetch received. The app serves the file with a content type
taken from the path's extension, not from the response: a path ending in `.js`
is served as JavaScript.

After `app_deploy`, local scripts, stylesheets, images, audio and video named by
the page use a URL under `./api/assets/<release>/`. Local import-map targets and
scopes, and relative URLs inside stylesheets and module scripts, stay in that
release too, except one that names `./api/`: a module's
`import … from './api/client.js'` still reaches the app's API. Those URLs keep
the same bytes even after another deploy or a rollback, so a browser may cache
them for a year. The page itself, app data, and the ordinary file addresses
still revalidate; they show the current release. A page with its own `<base>`
keeps its chosen URL behavior. App access is checked whenever a request reaches
the server, including a request for an older release.

A private app can serve selected release assets to everyone through
`assets.public` in its Wrangler config. List paths relative to the served
folder. A path ending in `/` includes the directory's fingerprinted assets. For
example, `"public": ["favicon.svg", "fonts/"]` serves the favicon and the fonts
directly from the release. The app's own pages, worker routes and store keep
their access rules. The platform's compiled packages under `__packages/`, such
as the kit stylesheets, are always served to everyone without asking the Worker,
so they need no entry.
