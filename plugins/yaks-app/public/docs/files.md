---
doc:
  title: Files and Uploads
guide:
  slug: files
  asks:
    - say: 'Let people attach a photo when they add a recipe, and show it beside the recipe later.'
      needs: ['api:./api/blob']
  brief: private draft previews, files, releases, uploads, guest album links, erasing uploads for good, photos of other people and children, searchable PDFs and web pages, scanned documents, document questions and page citations
  description: >-
    Build and check a private draft with app_preview before app_deploy: phone
    and desktop screenshots, page console and errors, isolated test data and a
    private preview URL. app_deploy's reload levels and the yak-release event,
    with a notice keeping unsaved input; app_files: what a write returns, the
    patch and fetch ops, version history and restore, page URLs and 404
    handling, icon.png and icon.svg for the app's icon. A resumable file queue
    for a folder, drop, or picker; upload() for one file and the ./api/blob
    URL serving its bytes; MCP uploads from ChatGPT or local files, inbound
    email fallback, attachment and image rows, file metadata,
    multipart uploads, who may upload, guest album links, deleting or erasing an
    upload, photos of children, vocab.json size and type limits, ?width= image
    sizes, ?download of the original, ./api/blob/zip of many files, a gallery
    without duplicates, and publish() for a public file at a path of the app's
    URL, ahead of its worker, whatever its access.
---

# Files and Uploads

An app's store cannot hold raw bytes: you cannot write a file into a component
the way you write a title or a number. This page covers how you write the app's
own files with `app_files`, then, for the files its visitors send, what `upload`
accepts and returns, the URL they are served from, the two rows one upload
writes, who may upload and who may read, how to delete an upload and how to
erase one for good, how the app limits which files it accepts, downscaling a
phone photo so it uploads quickly, and a photo gallery that does not show the
same picture twice.

## Writing app files with `app_files`

The app's own files — `index.html`, the css and js beside it, `vocab.json` — are
written with `app_files`. **Writing a file needs no `op`**: give it a `path` and
a `content`, or a list of them as `files: [{path, content}, …]`. The files stay
in a private draft until `app_deploy` releases them. A refused deploy leaves the
previous files, vocabulary and worker serving together.

Use app files for code, configuration and interface assets such as icons. Keep
photos, PDFs, archives and other source data in uploads at
[`./api/blob`](#http-endpoints-for-uploads-apiblob), including files the builder
brings in. Store structured records as app rows. When a record needs an original
file, use [MCP uploads](#uploading-through-mcp) and save its file reference in
the row.

### Drafts

A change to a live app is a draft of that app, whether it fixes one line or
redesigns every page. The live app keeps serving while the draft is written and
checked, the person sees it at its own link beside the live app, and
`app_deploy` releases it. When you ask the Operator to change a live app, it
shows you the draft. You can release the draft yourself or ask the Operator to
release it. A new app is only for a new thing, never for a new version of one
that exists.

- Every write returns its draft id. Use `draft: '<id>'` to choose among several
  open drafts. With `draft` omitted, the tool selects this conversation's only
  current draft, or the app's only current draft. After the first release, read
  and history prefer this conversation's most recently edited current draft. If
  the choice is ambiguous, the tool lists draft ids, authors, ages, changed
  paths and calls to inspect them. With no current draft, a read sees the live
  files and a write opens a draft.
- A release of a draft leaves behind every draft opened before it and not
  written to since, such as the Options it did not take. A Save or a version put
  back leaves every draft as it was. Such a draft stays open, and `op: 'list'`
  marks it, but only a call that names it uses it: one that omits `draft` sees
  the live files, and the app's page shows live.
- Use `draft: 'new'` to open a separate draft over the live files.
  `drafts: [{files}, …]` writes two to four drafts for Options. Each entry's
  files are laid over the call's shared `files`. One entry is a plain write.
- `app_files(app, op: 'list', draft)` names the paths the selected draft
  changed, marks the ones it deleted, and names apart any it wrote that are the
  same as live again. It says when a release since the draft opened changed one
  of its paths too, and lists every other open draft: who holds it, which paths,
  since when. Nothing is locked.
- `app_deploy` releases one draft: the one named, else this conversation's, else
  your one open draft. Paths it did not change stay as live has them, and the
  other drafts stay open.
- `app_files(app, op: 'discard', draft)` closes a draft unreleased. What it
  wrote stays in each file's history for `op: 'restore'`.

### Working beside other agents

Several agents can change one app at the same time, each in its own draft. A
**task** says what each one is doing. An agent's change to an app belongs to the
task its conversation holds.

1. Start a task before the first change, with the person's request in their own
   words:

       task_new {
         space: 'ada',
         title: 'Add a map to the farm page',
         status: 'wip',
         request: 'Can the farm page show where we are?'
       }

   To take a task that is already filed, use `task_update` with its id and
   `status: 'wip'`.
2. Read `app_files(app, op: 'list')`, or `app_list` naming the app. Both list
   the agents working on the app: the agent, the person it works for, its task,
   its last change and when. Choose work that does not overlap theirs, and tell
   the person if it does.
3. Make the change and release it with `app_deploy`. The release's commit is
   kept on the task.

A change made without a task is saved, and a task is made for it. Until that
task has a title and the person's request, each change's answer ends with one
line that asks for them and gives the task's id. A release is never held back
for them: `app_deploy` releases the draft, and its answer ends with the same
line. The first line of `message` becomes the title of a task that has none.

An agent is listed as working until it releases, or until an hour after its last
change. Finished work is listed for 24 hours. Nothing is locked. A person's own
edits need no task.

### Options

Build one app: the one you judge best for the person, whole, released as its
first version. Offer options only when they ask for them, or when what they
asked for could be apps that work differently and nothing tells you which they
mean.

Options differ in kind: each takes a different approach to the person's problem,
with a different structure, workflow or main screen. Two looks of one app
(another palette, typeface or arrangement of the same screens, other words) are
one option. Give each option a line saying what is different about it, and drop
any whose line describes another's app with a different look.

1. Make two or three drafts in one `app_files` call, each entry in `drafts`
   holding all of its own files, since files the options share would make them
   one app.
2. Ask one decision with `decision_new`: a choice for each draft, its label the
   option's name, its description the line of what is different, its `shows` the
   draft's id. The person sees each draft's preview above its button.
3. Release the chosen draft with `app_deploy` and discard the rest.
4. Save what was chosen and the reason they gave with `store_memory_save`.

## Checking a draft with `app_preview`

Build and check the app through the connector before releasing it. No local
checkout, shell or computer is needed:

1. Write the files with `app_files`, or copy them from the sandbox with
   `sandbox_ship`.
2. Call `app_preview(app: 'recipes', width: 390, height: 844)` for a phone, then
   `app_preview(app: 'recipes', width: 2560, height: 1300)` for a wide monitor.
3. Read the screenshot, console messages, JavaScript errors, HTTP status, the
   layout lines (whether the page fits the window's width, what reaches past its
   edge when it scrolls sideways, and which boxes their text spills out of) and
   WCAG 2.1 AA accessibility report. Fix the reported problems before deploying
   and preview again. Each problem names its rule, element and one-line fix.
4. Release with `app_deploy` and share the released app's URL.

A preview shows the draft's copy of each file it changed beside the live copy of
every other file, as releasing it would. When a release since the draft opened
changed one of the draft's files too, `app_preview` names those files. An error
in that preview may come from the draft's older copy calling code the release
changed, so bring the live changes into the draft before releasing it.

Opening a draft preview after the platform compiler toolkit changes rebuilds the
preview on demand, even if the draft was not edited. The preview link and its
data branch stay the same.

A preview link opened while its draft is still building shows a page that says
so and tries again until the preview is ready. Files that need the new build
wait for it. A compiled script whose URL already names its content can load
while the next build runs, as long as the preview link still allows access.

`app_preview` never returns that page as the app. If it meets it, when it opens
the draft or because a file changed while it was looking, it starts again from
its first step, for up to 30 seconds after it first met it. Steps that write to
the draft's data can then run twice. A draft still building after that gets a
refusal that says so, with no screenshot or page check: preview it again once
nothing is changing its files.

`app_preview` waits and retries browser allocation when the browser service is
rate-limited. If the browser still cannot open within the preview's time limit,
the preview returns `browser_timeout`; retry the preview.

A new app is released this way as soon as its first draft works: its first
version serves at `https://<space>.yaks.app/<app>/`, private to the space when
`app_new` made it `access: 'private'`. A change to an app that is already live,
and each of the Options, is shown to the person at its draft's link.

Pass an open draft id as `draft` to choose a draft. Omit it to preview this
conversation's only current draft or the app's only current draft. Use
`released: true` to preview the live app. Wait for `app_deploy` to report
success before previewing a new release. During deployment the previous release
may still serve. A released or discarded draft id is closed. When no draft is
open, an `app_files` write without `draft` opens a new one.

`path: 'about/'` opens another page. `wait` is milliseconds after
DOMContentLoaded to capture asynchronous rendering and diagnostics, from 0 to
3000. Left out, the capture comes once the page has loaded nothing for 200 ms,
within 1000 ms, or within 5000 ms while a request for its data is still out.
`screenshot: false` omits the PNG. With `steps`, the browser still runs the
steps and returns page diagnostics. With no steps, it returns only the preview
URL and skips the browser. `width` and `height` are 240 to 2560 CSS pixels
(default 1280 by 900).

`for` takes who the app is for, in the person's own words. A model shown only
the words the app's pages show, and those words, names each line a visitor would
find odd, and the preview returns those lines with the rest: rewrite them.
`keep: true` on a preview of the release saves its screenshot as the picture of
the current release.

Use `steps`, up to six of them, to interact with the page before capturing it.
For example, `steps: [{type: 'Basil', into: '#name'}, {press: 'Enter'}]` fills
and submits a field. The steps run against the draft's isolated rows. With
`released: true`, a private app opens with your sign-in, and the steps can
change live rows. Use `{history: 'back'}` and `{history: 'forward'}` to check
view navigation.

The accessibility report uses a vendored axe-core checker, including WCAG 2.0
and 2.1 A and AA rules. `accessibility.problems` lists every affected element;
`accessibility.review` lists elements needing manual review. The chat reply
shows up to 30 problems and five review items, with remaining counts. Findings
never refuse a preview or release. Automated checks do not prove conformance;
check keyboard use, reading order and content as well.

The URL is the draft's short link, `https://<space>.yaks.app/<app>/~<code>/`:
`draft` names it, else this conversation's own, else your one open draft. Anyone
holding it opens the preview with no sign-in, on a TV or another device, so keep
it to whom it is for. The link does not expire, and `app_preview` gives the same
one each time. It opens until the draft is discarded or
`app_preview(app: 'recipes', draft, revoke: true)` ends it; leave out `draft` to
end every preview link of the app. Once the draft is released it shows what was
released with read-only access to shared live rows, even in a private app.
Preview links do not sign in as anyone or show personal rows, including through
the preview worker’s store bindings. Each draft has a link and a branch of the
app's store of its own, so several drafts preview side by side. The preview
reads the app's shared rows as they stood when the draft was first previewed, in
the draft's vocabulary, and what its pages write stays on the draft's branch.
Files its pages upload, whole or in parts, keep their rows on that branch too,
as do whole-file uploads through `env.STORE` or `env.APP` in the draft worker.
See [Backend Code](code.md) for the worker bindings.

Shared previews open without a yaks.app session and have no feedback pill. On
the published app, signed-in visitors can choose **Send feedback** to start a
private conversation with the app's Operator. See
[Feedback from a page](errors.md#feedback-from-a-page).

Releasing the draft releases its files, vocabulary and worker; the rows its
pages wrote stay on the branch, out of the live app, and the answer says how
many. They merge only when asked for: `app_deploy` with `rows: 'all'` merges
them as it releases, and `app_deploy` naming the released draft with
`rows: 'all'` merges the rows it left, releasing nothing. Until then the branch
stays, and `app_files` `op: 'discard'` naming the draft drops it and them. A
release of code and copy leaves the people's own rows as they are, with nothing
written to try the draft out among them.

A merge takes each property against its value when the draft was first
previewed: one only the preview changed takes the preview's value, and one the
live app changed meanwhile keeps the live value, so nobody's live writes are
lost. A property both changed is asked of the person who merged it, in their
Updates, with its value then, the draft's and the live app's; nothing else the
preview wrote merges until each is answered, and a live change made after they
were asked is asked about again rather than written over. Once merged, the
branch is dropped. Discarding an unreleased draft drops its branch and what its
pages wrote. A draft that changes a word in a way `app_deploy` would refuse is
refused in its preview the same way. An app no release has seeded yet takes its
draft's seed files on the branch, as its first release would, and a seeded app
takes a changed seed there as its next release would: new fixed-eid rows, and
new values where nobody has changed the row since. A draft whose
`wrangler.jsonc` binds `d1_databases`, `r2_buckets`, `vectorize`,
`durable_objects` or `migrations` is refused a preview, since those run only in
a release: release it with `app_deploy` and preview with `released: true`.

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

## Visitor location

Read the visitor's approximate country and continent from the page's navigation
timing entry. The values come from Cloudflare's IP geolocation and are available
without a permission prompt or an additional request.

```js
let navigation = performance.getEntriesByType('navigation')[0]
let metric = navigation?.serverTiming?.findLast(({ name }) =>
  name === 'yak-location'
)
let [country, continent] = (metric?.description ?? '-').split('-')
```

Each value is a two-letter code, such as `UG` for Uganda and `AF` for Africa.
Either value can be an empty string. Provide a default for visitors whose
location is unknown. The platform adds the location to each navigation response
after the shared edge cache is read, so every visitor can use the same cached
HTML.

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
(`assets.run_worker_first`, [Backend Code](./code.md)) has no other routes:
unset, a missing page answers as `"404-page"` does. A missing file with an
extension is a 404 in every mode.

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

## Releases and reload notices for open pages

`app_deploy` makes the draft a new release. Use the optional `message` to
describe what you changed and why in the person's terms, including what they can
now do or see. If you omit it, the release summarizes the file changes. Before
changing an existing app, read its recent release notes in `app_files` with
`op: 'read'` or `op: 'list'`. `app_versions` shows the version history, and the
app's Git history uses each note as its commit message. Sign in with
`yak auth yaks.app` to set up the Git credential helper for your yaks.app
spaces. Then clone the space with Git.

```sh
yak auth yaks.app
git clone https://jeff.yaks.app/.git
```

Replace `jeff` with your space slug. Each app is under `apps/<slug>/`. For one
app's history, clone `https://<space>.yaks.app/<slug>.git`. The helper hands Git
a short-lived grant for the space when you clone, fetch or push.

Owner and editor seats can push from either clone. In a space clone, push to
`main`.

```sh
git push origin HEAD:main
```

Each space commit releases the apps whose files it changes and uses its full
commit message as their release note. If an app fails to release, Git reports
the app and cause. Pull before retrying a non-fast-forward push.

Erasing an app for good from the trash rewrites the space's history without it,
from the first commit that held it. A commit that changed only the erased app
stays in the history with its author and date, and its message becomes "Changed
an app since erased". In a clone made before, the next `git fetch` reports
`main` as a forced update, and `git pull` reports that the branches have
diverged. Keep any commits of your own on another branch, then run
`git reset --hard origin/main` to take the rewritten history. A clone made
before the erasure keeps everything it had already fetched, the erased app's
files included, and the platform cannot remove them from it. A push that would
bring any of it back, such as a merge of the old `main` or a commit holding the
erased app's folder, is refused with the commit it names; move your own commits
onto the rewritten history and push again. An app in the trash keeps its history
until it is erased.

In an individual app clone, use `git push origin HEAD:draft`. This stages the
commit for `app_deploy`, which releases the draft and advances the app’s `main`
branch. Once that draft is released or discarded, pushing the same commit again
opens a new draft of it, unless the app is already serving that commit.

    app_deploy(app: 'church', base: 19, message: `Adds a Christmas services
    page and links it from the home page's menu.

    The church asked for one page listing the Christmas Eve and Christmas Day
    services; it reads the service rows, so new ones show up without a deploy.
    The menu now has five entries, so it wraps to two lines on a phone.`)

Use `app_deploy` or `yak admin push` for a single app release. Pass `if_live` to
`app_deploy` when the release must not proceed if the live version changes. Use
`0` before the first deploy. `confirm: true` can override a stale `base`, but
cannot override `if_live`.

For `yak admin push`, update a checkout that is behind `origin/main` for the
app's source before pushing. Use `app_rollback` to restore a retained release. A
commit that touches several apps goes through native Git push to the space
repository.

An already-open page keeps its release's file URLs, but its data is live: a
newer release may change the contract that page uses. The platform checks for a
new release when one is pushed through the app's own socket, when that socket
opens or reconnects, when the page becomes visible again, and on a persisted
`pageshow` (returning from the browser's back-forward cache). The return checks
run at most once a minute. A page with no socket that never hides does not learn
of a release until one of those moments.

The reload level is derived by **comparing the page's version with the newest
version**, not just from the last deploy:

- Identical file manifests mean **no notice**, even after a rollback or an
  explicit required mark.
- Dropping or retyping a declared component, tool or property, or crossing any
  release marked `reload: 'required'`, means **required**.
- Other file changes, including additive vocabulary changes, mean **optional**.

A deployer can raise the level for a contract the vocabulary does not describe:

    app_deploy(app: 'recipes', reload: 'required',
      message: 'Reload open pages so they use the new recipe fields.')

Use this when, for example, a worker route or the meaning of a value sent to a
peer changes incompatibly. The only explicit value is `'required'`. Leaving
`reload` out means **derive from the releases**, not "force optional"; a
deployer cannot lower a required change. `app_rollback` compares the page with
the kept version now live, including backward moves; dropping words or crossing
a required mark requires reload. `app_update` carries required marks from the
source releases it crosses. The identical-files rule still takes precedence.
Neither operation rolls back saved data; plan any store migration with the
release.

### Updates in an open page

A stylesheet update loads the new sheets before swapping them in. Changes to
HTML, `copy.json` and the assets they reference update the document in place,
keeping focus, scroll, open dialogs and typed values. Draft previews apply these
edits as each write arrives.

A script change shows a reload notice by default. To opt a same-origin module
into running again on an open page, declare it in the HTML:

```html
<script type="module" src="./theme.js" data-yak-hot></script>
```

Use this for an entry that can run again safely, such as a module that sets a
class from the current theme. The declaration must be present on both versions
of the page. Changed inline scripts, other script entries, and required releases
still need a reload.

The platform emits a cancelable **`yak-release` event on `window`** when it
learns of a changed release. Its `detail` includes `{version, reload}`. An
optional notice says **"A new version of this app is out"**, with Reload and
Dismiss. A required notice says **"This app has changed. Reload to keep using
it"**, with Reload. Reload saves the current tab's typed values before
reloading. Save or clear passwords and selected files before reloading.

### Custom reload notice

Call `event.preventDefault()` **synchronously in the listener** to suppress the
platform notice, then draw your own. Canceling hands the update to your app.
Keep a required notice visible, and let only an optional notice be dismissed.
Use `event.reload()` for the Reload action to preserve the open tab's drafts.

For example, put this notice in normal page flow, beside (not over) your form:

```html
<aside id="release-notice" hidden aria-live="polite">
  <p id="release-message"></p>
  <button id="release-reload" type="button">Reload</button>
  <button id="release-dismiss" type="button">Dismiss</button>
</aside>
```

Run this script after those elements exist. The form and its unsaved values are
untouched; reload happens only on the button click. For a required change, help
the person copy unfinished work before clicking it.

```js ignore
let notice = document.querySelector('#release-notice')
let message = document.querySelector('#release-message')
let reload = document.querySelector('#release-reload')
let dismiss = document.querySelector('#release-dismiss')

window.addEventListener('yak-release', (event) => {
  event.preventDefault()
  let { reload: level } = event.detail
  message.textContent = level == 'required'
    ? 'This app has changed. Copy unfinished work, then reload to keep using it'
    : 'A new version of this app is out'
  dismiss.hidden = level == 'required'
  dismiss.onclick = () => {
    notice.hidden = true
  }
  reload.onclick = () => {
    event.reload ? event.reload() : window.location.reload()
  }
  notice.hidden = false
})
```

This event is for the app's own releases, not for platform releases or a
borrowed app's releases. The script is supplied by the platform; there is no
client library upgrade or app rebuild needed to receive it.

## File history and restore

**No write or delete discards bytes.** Before a write replaces what is at a
path, the previous bytes are kept — addressed by their own sha256, beside the
app — and recorded in that path's history. A file you just overwrote can be
restored with one call, so you do not have to keep your own copy of what it
contained.

    app_files(app, op: 'history', path: 'index.html')
    → index.html in yourname/recipes:
      now — 4213 bytes, sha256 9f2a…
      - until 2026-09-06T14:20:11Z — 3980 bytes, sha256 c41d…, by an owner
      - until 2026-09-04T09:02:47Z — 1204 bytes, sha256 7b19…, by an owner

Each entry means **"the file was these bytes until this time"**: the time and
the name belong to the write that replaced those bytes. So the top entry is the
version before the current one, and `now` is what the app is serving at this
moment.

**`op: restore` restores a version.** With only a `path`, it restores the newest
entry, which undoes the last write:

    app_files(app, op: 'restore', path: 'index.html')

`sha` picks one entry from the history by its hash. `at` picks a time:
`at: '2026-09-05T00:00:00Z'` restores the file the app was serving then. Use
`at` when you know _when_ the file was still right but not _what_ it contained.

A restore is **itself a write**, so the bytes it replaces are kept in turn, and
another restore can undo it. Nothing rewrites the history.

**With no `path`, `op: restore` goes back one write.** Every file the app's
newest write changed returns to what that write replaced, together, and a file
the write made is removed. This is what to do when someone says "go back".
Asking again goes back one more write, rather than putting back the one just
undone:

    app_files(app, op: 'restore')

Active file history keeps **30 days**, and always at least the last 20 versions
of a file, whichever reaches further back. Older history moves into recoverable
trash and its bytes stay. Time passing never purges them. Bytes a kept deploy
names remain available, so `app_rollback` works for every version `app_versions`
still lists.

File history restores one file, or one write. The other restore tools:
`app_rollback` restores every file of a whole deploy at once, `store_restore`
restores saved app data while keeping orders, refunds, buyer access and sale
receipt delivery status, and `app_restore` restores an app that was deleted.

## The app's icon: `icon.png` and `icon.svg`

Give the app one square image beside `index.html`, such as `icon.svg`,
`icon.png`, `icon.jpg` or `icon.webp`. yaks.app serves a favicon, a 180×180
Apple touch icon, and 192×192 and 512×512 PNG manifest icons, including a padded
maskable icon, from that image. For a private app, only readers can access its
artwork. Signed-out visitors receive generic install icons. The app uses the
yaks.app mark until it has an icon.

Use `app_files` with `op: 'fetch'` to save a picture from a URL. When writing an
SVG, give it the SVG namespace and a viewBox, and draw any lettering as paths so
it renders without fonts.

The platform adds the install links to the served page. The home screen icon is
independent of images in the app's header. For a public app with a release
manifest, the platform carries over its settings and supplies the icon entries.
The page can supply theme colours with `<meta name="theme-color">` or the
`--theme-color` CSS custom property.

An installed app can also show a splash while opening. Android uses the
manifest. On iOS the platform serves startup images for the app's icon and
background, including a dark version when the app specifies a dark background.
An app can supply its own `apple-touch-startup-image` links.

## Uploading files from a page

Use the client’s upload queue for files a person adds to an app. The kit drop
zone accepts a folder, a drop, or a picker selection and shows each file’s
progress. Add `@yaks/ui` and `@yaks/ux` as platform dependencies and load the
[kit styles](./kits.md#the-apps-style-guide).

Put `<div id="uploads"></div>` on the page and run this from its TypeScript
module:

```ts ignore
import { bindUploads } from '@yaks/ux/upload'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'

let { uploads } = await import(new URL('api/client.js', document.baseURI).href)
await wear({ kits, theme: themes.linen })
bindUploads(document.querySelector<HTMLElement>('#uploads')!, await uploads())
```

Call `uploads()` when the page opens. The queue keeps each chosen file in
IndexedDB in this browser, scoped to the app and account, until the server
confirms it. Every file goes up in parts, and a file continues with the parts
the server still needs. The queue keeps trying on its own: after a dropped
connection, a request the connection stopped answering, a locked phone, or a
closed tab. Files left unsent go on as soon as any page of the app opens again,
whether or not that page shows its uploads. A file chosen with no connection is
kept and goes when the connection returns. When the space is out of room, files
wait and are tried again every five minutes, saying why. Only a refusal (a file
the app does not take, or a person who may not upload) stops a file, and the
file is kept with a Retry button. The drop zone says how many files are in and
how many are still going. Keep the page open until it has saved the selected
files to the queue.

When you are signed in, the app store keeps your pending filenames and sizes. If
the browser clears its cache, or you open the app on another device, the drop
zone names the files to pick again. Pick the same file or folder to resume its
existing upload. Cancelling deletes the pending row. Completing the upload turns
it into an attachment. Both release the cached file. Guest queues use the
browser cache.

An app with its own picker can call `let queue = await uploads()` and then
`await queue.add(input.files)`. `queue.watch()` returns the current queue rows
and a subscription for changes. Each `upload{path, name, bytes, mime, status}`
records the file; `upload_parts{size, sent}` shows accepted parts, and
`upload_result{blob, attachment, url, mime, bytes, w, h}` holds the completed
upload. These rows live in the page's graph. The blob door writes
`attachment{blob, mime, name}` in the app's store, so other pages and workflows
can read it with an ordinary store query. A photo app can watch `.attachment&*`
to display new photos or use an attachment as workflow input.

## Uploading a file with `upload`

For a file the app generates and sends immediately, the client also exports
`upload`:

    import { upload } from './api/client.js'
    let file = await upload(input.files[0])

It accepts a `File` from an `<input type=file>`, or any `Blob`, such as one from
a canvas or a `fetch` response. A second argument sets its name:
`upload(blob, { name: 'cake.jpg' })`. A `File` carries its own name; a bare
`Blob` has none unless you give it one.

It returns one object:

    { eid:   '9f2a…',                      // the bytes' own address
      attachment: '…derived…',             // the row naming them in this app
      url:   '/photos/api/blob/9f2a…',     // where this app serves them
      mime:  'image/jpeg',                 // the type the browser reported
      bytes: 51234,                        // how many there are
      w: 1600, h: 1200 }                   // pictures only

`mime` is the blob's own `type` — the browser sets it for a file from an input.
When the type is empty or `application/octet-stream`, a recognized filename
supplies it instead (`video/mp4` for `.mp4`, `audio/mpeg` for `.mp3`). An
unknown name gets `application/octet-stream`. `w` and `h` are there only when
the bytes are an image that declares its size; otherwise both keys are absent.

## Uploading through MCP

In ChatGPT, select the file already attached to the conversation and ask
yaks.app to upload it to the destination app. `app_upload` takes `space`, `app`
and `file`. ChatGPT supplies the native `file` input and yaks.app reads its
temporary download URL. If the host omitted the filename, pass the original as
`name`. The chat's code environment does not need network access.

In Claude or another MCP client with access to the local file and outbound
HTTPS, compute the file's SHA-256 and byte count locally. Call `app_upload_link`
with `space`, `app`, `name`, `sha256`, `bytes` and optional `mime`. Send the
original bytes as a raw `PUT` body with the returned `Authorization` header. For
a shell, keep those returned values in variables.

```sh
curl --fail-with-body --request PUT --header "Authorization: $UPLOAD_AUTHORIZATION" \
  --upload-file "$FILE" "$UPLOAD_URL"
```

The upload authorization is private and expires after at most ten minutes. It
authorizes only the specified file into the selected app. You can retry the same
transfer until expiry. Both paths take up to 100 MiB per file and honor the
app's upload limits and the space's storage allowance. The file uses the app's
normal read permissions. Use a private app for private originals. A private
`url` opens for a signed-in reader, as in the `app_preview` browser, and answers
401 to a sandbox's `$YAKS_TOKEN`.

`app_upload` and the binary `PUT` both return
`{blob, attachment, sha256, name, mime, bytes, url}`. `blob` is the SHA-256 of
the original bytes. `attachment` identifies the row that records the filename
and MIME type. These are the same uploads a page's `upload()` makes, so they
keep embedded metadata and are available without a deploy.

To read an upload back through MCP, call `attachment_read` with `app` and either
id as `attachment`. It returns UTF-8 text, or the original bytes with
`encoding: "base64"`. `sandbox_write` with the same `app` and `attachment`, and
a `path`, copies the bytes into the sandbox. Both use your own access to the app
and read files up to 32 MiB.

### Publishing a file through MCP

For “a public link to this picture,” add `path` to `app_upload_link`, for
example `pictures/cover.png`. Send the file with the same `PUT` request above.
The `PUT` returns `{path, url, sha, mime, size}`. Give the person the returned
`url`, not the upload URL. Anyone can open the public URL without signing in.

Only the app's owners and editors can publish. If a file is already published at
that path, the tool or the `PUT` refuses and names the existing URL. Omit `path`
for an upload that uses the app's normal read permissions instead.

### Uploading a local file with `yak`

`yak app upload` reads a local file, computes its SHA-256 and byte count, and
prints the URL. Omit `--path` for a normal upload. To publish a picture at an
app-relative path, use:

```sh
yak app upload cover.png --app "$APP" --path pictures/cover.png
```

### Linking an upload to an existing document

Use `graph_schema` in the destination app to inspect the document's file
property. Use `graph_apply` in that same app to patch the existing document's
eid with the returned `blob` or `attachment`, according to what the property
references. Leave the other document fields out of the patch to preserve them.
For a property that references the blob eid, send this bundle in `entities`,
using the component and property names from the app's schema.

```js ignore
{ entity: { eid: documentId }, [component]: { [property]: upload.blob } }
```

If the app uses a `contains` edge for files, write an `edge{from, to}` with
`from` set to the document eid and `to` set to `attachment`, and include the
`contains{}` component. One document can have several such attachments.

### Inbound email fallback

If the connector cannot pass the attachment or the client's code environment
cannot send HTTPS, email the original file as an attachment to
`<space>.<app>@yaks.app`. Find the message with `mail_list` or `graph_query`
over `.mail` in the app's store. From the message eid, follow its `contains`
edges to the uploaded attachments. You can then use their attachment ids or
their `attachment.blob` values to update the document as above. See
[Receiving email](./mail.md#receiving-email).

## Searching documents

Uploading a PDF, Word `.docx`, spreadsheet (`.xlsx`, `.xls`, `.xlsm`, `.xlsb`,
`.ods`, `.numbers`), `.odt`, `.csv`, web page (`.html`, `.htm`, or the type
`text/html`) or plain text (`.txt`, `.md`, or the types `text/plain` and
`text/markdown`) also extracts its text in the background. Use the same
`upload(file)` call above. The original stays downloadable; the app does not
need a conversion service or another search index.

Automatic extraction supports files up to 16 MiB. A larger file is kept and its
attachment gets `failed{reason}` explaining the extraction limit. A file that
still cannot be read once its retries are spent (the model timing out on a
scanned page, say) gets `failed{reason}` naming the error. Scanned pages render
at up to 144 dpi, with their longest edge capped at 2,400 pixels. Tiny or
unreadable print can still need a clearer original.

PDFs are read page by page. Pages containing images are rendered in full and
transcribed, so scanned pages, rotated scans and pages with text over a scan are
searchable too. The renderer preserves the PDF's page numbers. Office conversion
produces one searchable document section, labeled `Document`; it does not invent
printed page numbers for reflowable Word files, sheets or web pages. Plain text
is its own text, read without a conversion. A web article a worker fetched is
kept this way: Document Q&A (<https://yaks.app/docs/library.md>) has the worker
route, and the connector's `library_add` adds documents from web addresses, from
files attached in chat, or from bytes sent along.

Extraction writes `document_page{document, blob, page, location, text}` rows.
`text` is indexed by the app's existing full-text and meaning search. The
`document` reference names the upload's `attachment{blob, mime, name}` row, so
changing its name changes citations without extracting again.
`document_text{blob, pages}` on that attachment marks completed extraction.
Completed pages are reused after an interrupted extraction. The same upload is
extracted once; replacing or deleting it removes its old searchable pages. Pages
inherit the source entity's personal visibility.

An ordinary query finds pages:

    zoning .document_page&*

A page can request hits with citations directly:

```js ignore
let searchDocuments = async (words, semantic = false, scope) => {
  let response = await fetch('./api/documents/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ words, semantic, scope }),
  })
  if (!response.ok) throw await response.json()
  return response.json()
}
```

This search reaches everything an ordinary search does: the app's rows (a
meeting, a notice, a page of the site) and the text inside its documents. It
matches by words, the way a bare word in a query does, and with `semantic: true`
by meaning too, the two rankings merged into one. A hit on a document page is
`{eid, document: {eid, name, url}, page, location, text}`; `document.url` opens
the original PDF at `#page=N`. A hit on a row is
`{eid, title, components,
text}`, where `text` is its components written out. A
hit found by meaning also carries `score`. Each request returns up to ten hits.

`scope` narrows what it reaches. It is a filter line, as a query takes, and
everything is the default:

```js ignore
await searchDocuments('seconded', false, '.document_page') // documents only
await searchDocuments('board', false, '.meeting') // meetings only
```

Full-text search is available to anyone who may read the app. Semantic search
embeds the question and follows the same model permissions as `./api/ai/run`:
members who may write, or a writable app with `models: 'open'`. Search words and
questions are limited to 4,000 characters.

`POST ./api/documents/ask` with `{words: 'your question'}`, and an optional
`scope`, retrieves by words and meaning together and answers from those hits.
Its reply is `{answer, citations}`. Each citation is a hit as above, without its
`text`: a document page or a row. Only retrieved hits can be cited. If nothing
matches, the answer says so. The same model permissions apply.

Text extraction itself makes no model call on a text-only PDF; Office conversion
uses Workers AI's free `toMarkdown` conversion. A scanned page is transcribed,
and `./api/documents/ask` answered, by `@cf/google/gemma-4-26b-a4b-it`, which
OpenAI's GPT-6 Luna answers at its price ([AI Models](./models.md)). Page
embeddings and semantic query embeddings use `@cf/qwen/qwen3-embedding-0.6b`
($0.0118 per million input tokens). Answers are separate model calls. All model
costs spend the space's one budget, alongside the app's other use. Costs vary
with page content and answer length; there is no separate document allowance.

Cloudflare's PDF conversion extracts existing text; it does not OCR scans. The
platform renders and transcribes scanned pages explicitly. See
[Cloudflare's conversion behavior](https://developers.cloudflare.com/workers-ai/features/markdown-conversion/how-it-works/).

## Content addressing

`eid` is the SHA-256 of the bytes, in hex. Nothing else affects it: not the
name, not the mime, not who sent it. This has three consequences.

**Uploading the same file twice under one name gives one upload.** Send the same
photo from two pages, two devices, or twice from one form, and the second upload
gets the same eid, the same object, and the same row — so a page does not need
to track what it has sent; it can send again and read the result.

**The bytes at an address can never change.** The name and type can differ
between uploads of the same bytes, so `GET ./api/blob/<eid>` redirects to a
versioned URL that also names them. A browser may keep that redirect for a week
and the versioned response for a year. An app checks access before serving
either URL, and its browser responses are private to that browser's cache.

**The address is not a secret.** Anyone who may read the app may read any blob
in it, and someone holding the identical file can compute its eid without
asking. So never use a blob address as access control for something private.
Content addressing does not avoid the transfer: the upload endpoint reads every
byte to hash them, so re-uploading a 4 MB photo costs 4 MB every time. A file
large enough to be uploaded in parts is the exception (below): the page sends
its SHA-256 first, and bytes the app already holds are not sent again.

## The rows an upload writes: `blob` and `attachment`

The upload endpoint writes two entities through the app's own `/apply` endpoint,
recorded as written by the person who uploaded — so `.created` names the
uploader, as for any other row. The **content** row has the bytes' own eid and
records facts about the bytes; the **use** row records the name this app gives
them:

    { entity: { eid: '9f2a…' },
      blob:  { bytes: 51234 },
      image: { w: 1600, h: 1200 } }        // pictures only

    { entity: { eid: '…derived…' },
      attachment: { blob: '9f2a…', mime: 'image/jpeg', name: 'cake.jpg' } }

`upload()` returns the content eid as `eid` and the attachment eid as
`attachment`. Keep the attachment eid when a row needs the file's name or type.

The attachment's eid is derived from the bytes, the type and the name. Uploading
the same file again under the same name writes the same two rows. The same bytes
under another name share the content row and get an attachment of their own, so
one upload never renames another. An upload without a name does not take another
upload's name.

A blob address describes the file only from rows the person asking can read:

- The short address, `./api/blob/<eid>`, uses an attachment they can read. With
  access to the content row alone, it serves the bytes with no filename and a
  type read from the bytes.
- A versioned address, `file.url`, serves the name and type it was issued with
  while an attachment they can read has them. Otherwise it serves the bytes as
  the short address would.
- When they can read no row naming the bytes, both answer `404`.

**To list uploads, subscribe to the use rows.** `subscribe('.attachment', draw)`
keeps the list current as uploads appear, change or disappear.

    subscribe('.attachment', (rows) => {
      draw(rows.map(({ attachment }) => ({
        url: `./api/blob/${attachment.blob}`,
        name: attachment.name,
      })))
    })

`.blob` is not that list — a long `doc.body` is stored as a blob row too.

## Image width and height: `image`

`image` is on the content row — the eid your own row points at — because a size
is a fact about the bytes, however many attachments name them. The platform
reads it from the file's own header and never by decoding the image: png, jpeg,
gif and webp each declare their size in the first few dozen bytes. Any other
format gets no `image` at all, because a guessed size would be worse than none:
a page can measure the bitmap itself but cannot tell that a stored number is
wrong. A header that declares a size of zero is a broken file, and also gets no
`image`.

So a gallery page can reserve each photo's space before any of its bytes arrive:

    let size = new Map((await query('.image'))
      .map((i) => [i.entity.eid, i.image]))
    let box = size.get(p.photo.blob)              // the eid the row holds
    if (box) { img.width = box.w; img.height = box.h }

With `width` and `height` set, the browser reserves the right rectangle, so the
layout does not shift as the images load; `aspect-ratio: ${box.w} / ${box.h}`
does the same for a fluid layout.

## Image sizes: `?width=`

Upload the original, and ask for the size the page draws. Adding `?width=` to an
upload's address answers a smaller copy of the image, made on the server from
the stored original, which is never changed:

    <img src="./api/blob/9f2a…?width=640"
         srcset="./api/blob/9f2a…?width=640 640w,
                 ./api/blob/9f2a…?width=1280 1280w"
         sizes="(max-width: 700px) 100vw, 640px" loading="lazy" />

- The widths are 240, 360, 480, 640, 960, 1280, 1600 and 2048. Any other width
  is `400 image_width`.
- The copy fits inside a square of that many pixels, keeps its proportions and
  is never larger than the original. It is a WebP.
- It works for png, jpeg, gif, webp and avif. Any other file is
  `415 image_type`. For a video, it is a frame of the video at that width.
- `&crop=left,top,width,height` cuts a region out of the image before it is
  sized: each number a fraction of the image's width or height, so
  `?width=480&crop=0.5,0,0.5,1` is its right half, 480 pixels wide. A crop
  outside the image is `400 image_crop`. Images over 20 MB, and videos, have no
  crops.
- It is read with the upload's own permissions.
- `?download` answers the original's bytes as a download, under the name it was
  uploaded with: `<a href="./api/blob/9f2a…?download">`. For many at once, see
  [`./api/blob/zip`](#many-files-as-one-download-apiblobzip).

So a gallery shows a 640-pixel copy of a 12-megapixel photo, a slideshow the
1600 or 2048 one, and the original stays whole for whoever downloads or prints
it.

## Many files as one download: `./api/blob/zip`

A link to `./api/blob/zip` downloads many uploads at once, as one zip file:

    <a href="./api/blob/zip?q=.attachment&name=Our%20wedding">Download all</a>

- `q` is a query, and every `attachment` row it answers is one file:
  `.attachment` is every upload, `.attachment.group=reception` the uploads in
  the upload queue named `reception`, `.attachment.mime~=video` the videos. The
  query is read page by page to its end, so the zip holds every file it answers;
  a query with its own `.limit` or `.after` holds what that window answers.
- `eid` lists chosen files instead, by the `eid` that `upload` returned or by
  the attachment row's eid: `?eid=9f2a…,c41b…`, in that order. A URL holds a few
  hundred of them; a query has no such bound.
- `name` names the download, `name.zip`. Without it, it is `files.zip`.
- It is read with the visitor's own permissions, as a single upload is: a file
  is in the zip only where they may read its row.
- Each file keeps its attachment's `name`. A name is made safe to unpack on any
  computer (no folders, none of `\ / : * ? " < > |`), and names that are the
  same apart from case are numbered: `cake.jpg`, `Cake (2).jpg`. A file with no
  name is called by the start of its eid, with its type's extension. The same
  bytes named twice are in the zip once.

The zip is streamed from storage one file at a time and stored without
compression (a JPEG or a video is already compressed), in the zip64 form past 4
GB. So its size has no bound and nothing holds it whole: a link hands it to the
browser's own download, which writes it to disk as it arrives. Do not `fetch` it
into a `Blob`, or build a zip in the page (JSZip and the like): either holds the
whole album in the tab's memory, which a phone runs out of long before an album
of video does.

A download that stops part way can be resumed. The answer has a
`content-length`, `accept-ranges: bytes` and an `etag` naming its files, so a
browser's Resume asks for the rest (`Range` with `If-Range`) and gets the bytes
the whole would have had there. If the chosen files changed in between, the
`etag` differs and the download starts again from the beginning. Asking again
gives the same zip while the files are the same. `HEAD` answers the size without
reading any file.

The first download of a file reads it through once more to work out its checksum
(a CRC-32, which a zip records for each file), kept as `blob.crc32` on its
content row; a later download, or the rest of this one, uses it.

| Answer               | When                                                  |
| -------------------- | ----------------------------------------------------- |
| `200`, `206`         | the zip, or the part of it a `Range` asked for        |
| `400 refused`        | neither `q` nor `eid`, or a query that does not parse |
| `400 too_many_files` | more than 50,000 files                                |
| `404 no_such_file`   | none of the chosen files can be read by this visitor  |
| `401` / `403`        | the visitor may not read the app                      |

## Embedded file metadata

`./api/blob` keeps the bytes it receives, including embedded metadata. The
resumable upload queue sends the original file. If you downscale a photo in a
canvas before uploading, the encoded image loses the original tags.

Read the original by the `eid` returned from `upload`, or by `attachment.blob`
from the upload queue. The background scan writes `metadata` on that SHA-256
entity, so every attachment to the same bytes in the app reads the same result.

    import { metadata, upload } from './api/client.js'

    const { eid } = await upload(file)
    const info = await metadata(eid)

`metadata(eid)` returns an object with the fields the scan found, `{}` when the
scan found no supported fields, or `null` when the scan is still pending or the
row is absent. The query uses the app’s ordinary read permissions. Use
`subscribe('.entity.eid=<blob-eid> .blob ?metadata', draw)` to see the result
when it arrives. Agents use `graph_query` with
`.entity.eid=<blob-eid> .blob .metadata` scoped to the app holding the upload.

| Properties                                   | Contents                                                                         |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| `taken_at`                                   | Capture date or timestamp. A timestamp without an offset is local to the camera. |
| `camera_make`, `camera_model`, `orientation` | Camera manufacturer, model, and EXIF orientation code (1–8).                     |
| `latitude`, `longitude`, `altitude`          | GPS coordinates in signed decimal degrees and elevation in metres.               |
| `caption`, `keywords`, `people`              | Embedded caption and lists of keywords and tagged people from EXIF, IPTC or XMP. |
| `author`, `created_at`, `modified_at`        | PDF document info author, creation date, and modification date.                  |

JPEG scans read the first 256 KiB. The other supported image formats and PDFs
are scanned up to 16 MiB. These limits apply to extraction. The original file
remains available at its upload URL. Metadata follows the original upload's
access, including GPS. Face portrait crops are encoded separately without source
metadata.

## Showing an upload from your own component

Store the upload's eid in a component the app declares:

    await apply({ photo: { caption: 'the cake', blob: file.eid } })

`photo` is the app's own component, declared in its `vocab.json`:

    { "$defs": {
        "photo": { "properties": {
          "caption": { "type": "string" },
          "blob":    { "type": "string" } } } } }

An app's own properties are `text`, `number`, `bool`, `time` or `url`, so a
blob's eid is stored as text. Then build the image URL from the eid, as a
relative URL: `img.src = './api/blob/' + p.photo.blob`.

`file.url` can be used directly as an `<img src>` as soon as the upload returns,
on the page where the person picked the file. Do not save it in a row: it is
path-absolute and includes this app's slug (`/photos/api/blob/9f2a…`), so a row
holding it breaks when someone installs a copy of the app at another address.

## HTTP endpoints for uploads: `./api/blob`

`upload` sends one POST, and the bytes are read back with one GET — ordinary
same-origin HTTP requests, which `curl` or a worker can also make.

    POST ./api/blob
    content-type: image/jpeg     ← the blob's own type, minus parameters
    x-yak-name: cake.jpg         ← optional, percent-encoded, then the bytes
    → {"eid": "9f2a…", "url": "/photos/api/blob/9f2a…",
       "mime": "image/jpeg", "bytes": 51234, "w": 1600, "h": 1200}

    GET ./api/blob/9f2a…    → the bytes
    Range: bytes=100-199    → 206, those 100 bytes

A header must be ASCII and a file's name may not be, so the name is sent
percent-encoded and the endpoint decodes it; the mime is kept to 120 characters
and the name to 200. GET and HEAD return the mime and name from the attachment
row. A single `Range: bytes=…` request gets `206` and `Content-Range`; a range
beyond the end gets `416`. Responses include a private cache header,
`content-security-policy: sandbox; script-src 'none'` and
`x-content-type-options: nosniff` — an uploaded HTML page or SVG opened in a tab
cannot run any script. A path that is not 64 hex characters, or bytes this app
never received, is `404 no_such_file`.

## Large files: uploading in parts and resuming

The queue and `upload(file)` send files of 32 MiB or more in parts. The queue
sends up to three files at once. It retries temporary failures and resumes
pending files when the app reopens. A direct `upload(file)` sends up to four
parts at once. Passing the same file to that helper again after an interruption
sends only the parts still missing.

An upload in parts is identified by the file's SHA-256 before it begins, so the
page reads the whole file once first to compute it. `digest(file)` from the
client library computes that hash, which is the eid the upload will return.

The server discards unfinished parts after seven days. A queue that resumes
after that starts sending the file again from its copy in this browser.

The endpoints, for writing your own client:

    POST ./api/blob/9f2a…          ← the file's SHA-256; its size, name, type
    {"bytes": 41943040, "name": "talk.mp4", "mime": "video/mp4"}
    → {"part": 8388608, "need": [1, 2, 3, 4, 5]}

    PUT ./api/blob/9f2a…/3         ← part 3: from byte 2 × part, part bytes
    x-yak-state: 1f83d9ab…         ← the hash state after bytes 0 to 2 × part
    → {"n": 3}

    POST ./api/blob/9f2a…          ← again, once every part is in
    → {"eid": "9f2a…", "url": "/photos/api/blob/9f2a…/…",
       "mime": "video/mp4", "bytes": 41943040}

`need` lists the parts not received yet. Every part but the last is `part`
bytes, a whole number of MiB. Every call may be sent again. A POST when nothing
is missing assembles the parts and answers what `POST ./api/blob` answers.

Each part is hashed as it arrives, continuing from the SHA-256 state named by
its `x-yak-state` header: the eight 32-bit words of the hash after every byte
before the part, as 64 hex characters, the state an incremental SHA-256
implementation holds between pieces. The first part starts from SHA-256's own
initial value (`6a09e667bb67ae85…5be0cd19`). The parts are assembled only when
each part's starting state matches the end of the part before it and the last
part ends at the file's SHA-256, so the bytes stored are the bytes the address
names; a part that does not match is dropped with a `400`, as is a part of the
wrong length. `409 upload_gone` means the upload is no longer in progress (seven
days passed): POST again to start it over. The space's free storage and the
app's size limit are checked against `bytes` when the upload begins, refused
with the same `space_full` and `too_large`, and the app's accepted type once the
file is complete, refused with the same `415`.

Deployed audio and video files use media types from their extensions: `.mp4`,
`.m4v`, `.mov`, `.webm`, `.mp3`, `.m4a`, `.aac`, `.wav`, `.ogg`, `.flac`, and
HLS `.m3u8` and `.ts` are recognized. File responses also support HEAD and byte
ranges, so a browser can start playback and seek without downloading the whole
file again.

## Upload and read permissions

Uploading is a write and reading the bytes is a read, so the app's `access`
decides both, exactly as it decides `apply` and `query`: on `public` anyone with
the link reads and an owner or editor uploads; on `open` anyone with the link
does both, so a guest at a party can add their own photo without signing in; on
`private` members read and an owner or editor uploads.

In a `private` app, someone whose only role is a custom
[app role](./sharing.md#teams-that-read-only-their-own-rows-and-files) reads an
upload only where one of the role's abilities selects it, so private files for
one team need no bucket of the app's own and no download route in `worker.js`.

Check whether the person may upload before they pick a file, not after the
upload fails:

    let who = await me()
    if (!who.writes) {
      show(who.signIn ? `<a href="${who.signIn}">Sign in to add one</a>`
                      : 'Only members of this app can add one.')
    }

A refused upload throws an error carrying the platform's own message:
`sign in to change this app` to a stranger, with `signIn` on it, and, to a
member who is only a viewer,
`you can read this app but not change it — an owner can make you an editor`:

    try { await upload(file) }
    catch (e) { e.signIn ? location = e.signIn : show(e.message) }

An app can keep uploads to fewer people than its `access` lets write, with a
`floor` in its `vocab.json`'s `blob`: `person` (anyone signed in), `viewer`,
`editor` or `owner`, the same levels a component's `floor` takes:

    { "blob": { "floor": "editor" }, "$defs": { … } }

An `open` library that answers anyone's questions keeps its documents to its
editors this way. An upload from below the floor is refused before any bytes are
kept, naming `attachment`, the row an upload writes:

    someone signed out may not write attachment in <app> — editor is the least that may: a grant of editor on the app, which an owner of the app or of its space gives

On an `open` app a signed-out guest's upload has no `created.by` at all. If the
gallery shows who added each photo, ask them for a name and save it in your own
row.

## Guest albums: a link to one album

A `private` app can still let a guest without an account see one album and add a
few photos to it, from a link or a QR code. The link is a **pass**, and the
platform checks it on every request, not the app's code.

A pass is a row the app's owner or editor writes:

    let pass = crypto.randomUUID()
    await apply({
      entity: { eid: pass },
      pass: {
        read: `.photo.album=${album}|.attachment.pass=${pass}`,
        uploads: 10,
        from: event.starts,
        until: event.ends,
      },
      capture: { album },
    })

- `read` is a query of the rows the link opens, as a role's read ability takes.
  Each file a guest adds through the pass is marked `attachment{pass}`, so
  `.attachment.pass=<the pass>` opens what came in through it. Leave `read` out
  for a link that only takes photos and shows none.
- `write` is a query of the rows the link may change, for a guest who adds a
  caption or answers an RSVP. [Guest Links Without an Account](guests.md) covers
  it.
- `uploads` is how many files each browser holding the link may add. Leave it
  out for a link that only views.
- `from` and `until` bound when the link works. Without `until` it works until
  the row is deleted. Changing `until` or deleting the row takes effect on the
  guest's next request.
- The app's own component on the same row (`capture` here, declared in
  `vocab.json` like any other) says what the pass is for, so the owner's page
  can list an album's links and their photos:
  `.attachment.pass.capture.album=<album>`.

Then the owner's page asks for the link and shows it, or draws it as a QR code:

    let r = await fetch(`./api/pass/${pass}?page=camera`)
    let { link, until } = await r.json()

`page` is where the link lands, relative to the app's root. Only the app's
owners and editors can ask for a link. Opening it keeps the pass in the guest's
browser and sends them to that page. A link that ended, or has not started,
answers a page saying so.

Make separate passes for separate jobs. A capture pass at the door
(`uploads: 10`, a day long, no `read`) and a viewing pass sent afterwards
(`read: '.attachment.pass.capture.album=<album>'`, a week long, no uploads) are
two rows and two links. A guest who opened both holds both.

On the guest's page, `me()` says what their passes allow. `writes` is false
unless a pass has a `write` query, but `upload()` works while a pass has uploads
left:

    let who = await me()
    let left = (who.passes ?? []).reduce((n, p) => n + p.left, 0)
    show(left ? `You can add ${left} more photos` : 'This link has added all it may')

Each entry of `who.passes` is `{pass, writes, uploads, left, until}`. An upload
past the count is refused with `pass_used` and the message "This link has added
all the files it may. Ask whoever shared it for a new one." A pass with no
`write` changes no rows, so give it one for a guest's name or caption.

Do not build your own guest tickets, session tokens or upload routes in
`worker.js`. A token the app invents is checked only by the app's code. Its
uploads skip the platform's limits and its reads skip the store's privacy, and
no one can revoke it from the store. Never use an album's id as the secret in a
link either: anyone who can read one row naming it can open the album.

## Deleting an upload

To delete an upload, delete its content row, at the upload's eid:

    await apply({ entity: { eid: file.eid }, $delete: true })

A delete can be undone, so the app tells people the photo was removed, not
deleted (Saying what the app does: hidden, or erased, below). To remove one for
good, erase it (Erasing an upload, below).

The same write deletes every attachment that points at the content row by
`blob`. Subsequent requests to its short or versioned address return
`404 no_such_file`. Bytes already downloaded cannot be recalled. The bytes stay
in the app's storage with the deleted rows in recoverable trash. `store_restore`
to a moment before the delete brings the upload back whole within its restore
window; retained trash has no automatic purge. A page listing `.attachment`
deletes `f.attachment.blob`, not the attachment row's own eid: deleting the
attachment row alone removes the name and keeps the bytes.

Delete your own row that points at the upload in the same batch, so the page
never draws a picture that is gone:

    await apply([
      { entity: { eid: p.entity.eid }, $delete: true },   // your photo row
      { entity: { eid: p.photo.blob }, $delete: true },   // the upload
    ])

An attachment that points at the bytes by `artifact`, or the content row written
again by an upload of the same file, keeps them served. Your own properties
holding the eid do not grant serving access, and the platform does not read your
files for `./api/blob/` addresses: delete or change what uses an upload when you
delete it.

Deleted uploads remain in recoverable trash and count toward the space's storage
limit until they are erased (Erasing an upload, below). Replacing a photo or
video removes its old serving rows the same way; its original bytes remain
recoverable until they are erased or the app is erased from the trash.

Whoever may delete an upload's row may delete the upload: an owner or editor any
upload, and on an `open` app, anyone else only what they uploaded. A refused
delete throws like any refused `apply`. The same bytes sent twice are one
upload, so deleting it deletes it for everyone who sent it.

Deleting the app (`app_delete`) puts it in the trash and keeps every byte, so
`app_restore` brings its uploads back with everything else. The app and its
uploads are erased for good 30 days after it was deleted, or sooner if an owner
confirms it on the confirmation page. That has no undo.

## Erasing an upload

A delete can be undone; an erase cannot. Erase an upload when the app has
promised that it is gone: an album that expired, a photo someone asked to have
removed. `erase` takes the upload's eid (`file.eid`, or `f.attachment.blob` from
a listing), or a list of them:

    import { erase } from './api/client.js'

    let { erased, files, bytes } = await erase(photos.map((p) => p.photo.blob))

One call does all of this, whether the upload is still standing or already in
the trash:

- The upload's content row is deleted, with every attachment that names it, and
  every saved copy of them leaves the trash and the store's history, so nothing
  in the trash can bring them back.
- Its bytes, and every size and poster made from them, leave the app's storage.
  The answer's `bytes` is how much that freed, and the space's storage counts
  them no more from its next hourly reading.
- From then on its `./api/blob/` addresses answer `404 no_such_file`, as after a
  delete.

It answers `{erased, uploads, files, bytes}`: every entity erased, the uploads
among them, how many there were, and the bytes freed. Erasing an upload that is
already gone erases nothing more and frees 0 bytes, so a retried erase is safe.

An eid that is not an upload is erased the same way: an app's own row, such as a
guest's name on a photo, is deleted and leaves the trash and history for good.
Erase your own rows that point at an upload in the same call, so nothing
recoverable still names it:

    await erase([p.entity.eid, p.photo.blob])   // the photo row and its upload

Only an owner or editor may erase, and so may the app's own worker through
`env.APP` ([Backend Code](./code.md)), which is how an app erases on a schedule.
A visitor on an `open` app may delete what they uploaded but not erase it. From
a worker, post the eids to `/trash/erase`:

    let r = await env.APP.fetch('/trash/erase', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eids }),
    })

What erasing does not reach: a copy a browser already saved or a person
downloaded, and `store_restore`, which for 30 days can bring back the rows
(never the bytes) if someone restores the whole store to a moment before the
erase. A restored row then names bytes that are gone, and its address answers as
a missing file.

### Saying what the app does: hidden, or erased

People take "deleted" to mean gone for good, and a delete keeps everything in
recoverable trash. So an app's own words follow what its code does, on every
button, confirmation, help text, terms page and privacy page:

- What `apply` deletes is "removed", "hidden" or "moved to the trash", never
  "deleted" or "permanently deleted".
- Only what the app erases with `erase` is "deleted" or "erased". A button that
  erases says it cannot be undone and asks for confirmation first.
- A promise of when something is erased ("photos are deleted 90 days after the
  event") stands only if the app schedules that erase, as below. Write the
  promise and the schedule in the same change.
- No promise reaches what erasing does not: copies people downloaded or saved,
  and a restore of the whole store within 30 days.

### Erasing an album when it expires

An app that promises to erase an album on a date erases it on a schedule, with
no page open: a command whose route in `worker.js` erases the album, and a
`call` with a `wake` at the expiry that runs it ([Scheduling](./wakes.md),
"Scheduling a command"). The command, in `vocab.json`:

    "expire_album": {
      "tool": true,
      "description": "Erase an expired album's photos for good",
      "input": { "album": { "type": "string" } },
      "required": ["album"],
      "worker": "/expire"
    }

When the album is made, the page schedules its end:

    let [expire] = await query('.tool.name=expire_album')
    await apply({
      entity: { eid: '$end' },
      call: { to: expire.entity.eid, args: { album: album.entity.eid } },
      wake: { at: album.album.expires },
    })

The route reads the album's photos and erases each photo row with its upload, a
batch at a time, through `env.APP`:

    let post = (env, path, body) =>
      env.APP.fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    export default {
      async fetch(req, env) {
        if (!new URL(req.url).pathname.endsWith('/expire')) {
          return new Response('not found', { status: 404 })
        }
        let { album } = await req.json()
        let r = await env.APP.fetch(`/query?.photo.album=${album}&?photo`)
        if (!r.ok) return r
        let photos = await r.json()
        for (let i = 0; i < photos.length; i += 200) {
          let eids = photos.slice(i, i + 200)
            .flatMap((p) => [p.entity.eid, p.photo.blob])
          let erased = await post(env, '/trash/erase', { eids })
          if (!erased.ok) return erased
        }
        return Response.json({ erased: photos.length })
      },
    }

A run that fails part way leaves a `failed` result on the call, and running it
again erases what is left: erasing what is already gone frees nothing and is not
refused. The album's own row can go in the last batch, or stay as a record that
it expired.

## Photos of other people, and of children

An app that keeps photos of other people (guests at an event, a class, a team)
keeps them for those people as much as for its owner, and photos of children
most of all. Build these in from the first release, not on request:

- **Private by default.** Make the app `private`, or show an album only to the
  people its owner chose (Upload and read permissions, above). Never make an
  album of children public, listed or searchable by default. Its owner may make
  one public, as their own choice.
- **No face recognition on children.** Recognition stays off unless the space
  owner turns it on and accepts its terms ([Photo Import](./photos.md),
  "Recognition and consent"). Do not offer to turn it on for an app of
  children's photos, and do not name or tag children where strangers can read
  it.
- **The location leaves with the original.** An original keeps its camera's GPS
  position, and the app's readers can read it (Embedded file metadata, above).
  Where strangers can view photos, downscale in the page before upload, which
  draws the picture again without its metadata (Size and type limits, below), or
  show only `?width=` sizes and never offer the original for download.
- **A way to report a photo and have it removed.** Each photo has a "Report"
  action anyone who can see it can use. It writes a row saying which photo and
  why, hides that photo from everyone but the owner at once, and tells the owner
  ([Scheduling](./wakes.md), "An app telling the Operator", or
  [Mail](./mail.md)). The owner then removes it for good with `erase` (Erasing
  an upload, above), photo row and upload together, or puts it back.
- **Terms and privacy text is a draft for the owner.** Write what the app does,
  in plain words: who can see the photos, how long they are kept, how to report
  one, and when they are erased (Saying what the app does, above). Show it to
  the owner as a draft to read and change before the app opens to guests.
- **No claim of legal compliance.** Never write that the app "complies with" or
  "is compliant with" a law (COPPA, GDPR or any other), or that it meets an age
  requirement. Whether it does is a legal question about the owner's business
  that the app cannot answer. Tell the owner which questions to take to a lawyer
  instead, such as whether the app collects personal information from children
  under 13.

Nothing that exposes a child to harm is built at all, whatever it would earn: no
public gallery of children with their names, schools or whereabouts.

## Size and type limits, and downscaling images

yaks.app sets no size or type limit of its own on an upload; the only limit is
the space's storage for photos and files. An app's author sets which files the
app accepts, in its `vocab.json`, with JSON Schema's own keywords for a file's
contents:

    {
      "blob": { "maxLength": 10485760, "contentMediaType": "image/*" },
      "$defs": { … }
    }

- `maxLength` is the largest size of one file, in bytes.
- `contentMediaType` is the accepted type: one media type, or a list of them
  (`["image/*", "application/pdf"]`), where `image/*` accepts every image type,
  as in an `<input accept>`.

If either is left out, there is no limit of that kind. The type is detected from
the bytes, never from the name or the type the upload declares, so a web page
named `cake.png` is not an image. A file that is too large is refused with
`413`, code `too_large`, before any of it is read; a file of another type with
`415`, code `unsupported_media_type`. Each carries a message a guest can act on:
"this app takes image/*, and this file is application/pdf". For an upload in
parts, the size is checked when it begins and the type once it is complete. A
letter's attachments are checked against the same keywords, and one the app does
not accept is left off the letter. An empty body is a 400, code `no_bytes`.

Keep the original when the photo matters: a wedding, a family album, anything
someone may print or download. The page shows it at the size it needs with
`?width=` (Image sizes, above), so it does not need a smaller file. Downscale in
the page before uploading only when nobody will want the original (an avatar, a
photo for a model to read), since a downscaled upload is all the app ever has:

    // A picture, at most 1600px on its long side, as a jpeg.
    let smaller = async (file, max = 1600) => {
      if (!file.type.startsWith('image/')) return file
      let bmp = await createImageBitmap(file)
      let scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
      let cv = new OffscreenCanvas(
        Math.round(bmp.width * scale),
        Math.round(bmp.height * scale),
      )
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height)
      bmp.close()
      return await cv.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
    }

    await upload(await smaller(file), { name: file.name })

Three details of that function matter. `Math.min(1, …)` never enlarges a small
image. A `Blob` from a canvas has no name, so pass the original's, or the
attachment row will have none. And resized bytes are new bytes: a downscale with
a different `max` or `quality` next time produces a different hash and uploads
again, so choose the values once and keep them.

Keep a photo whose original matters, such as a wedding's or a family's, as it
was taken: upload the file itself, show it smaller with `paint` from
`@yaks/photo-filter/draw`, and add a filter as a setting on its row rather than
drawn into its pixels ([Photo filters](photos.md#photo-filters)).

A `413` with code `space_full` means the space is out of storage, with a message
naming the space; changing the file will not fix it.

## Drag-and-drop and multiple files

Files arrive from a file input or from a drag-and-drop. Both give you a
`FileList`:

    let took = async (files) => {                 // one at a time
      for (let file of files) await add(file)
    }
    drop.addEventListener('dragover', (e) => e.preventDefault())
    drop.addEventListener('drop', (e) => {
      e.preventDefault()
      took(e.dataTransfer.files)
    })

`dragover` must call `preventDefault` or the browser opens the file instead of
passing it to the page, and uploading one at a time keeps a dropped folder of
twenty photos from making twenty requests at once.

## Example: a complete photo gallery

The whole page: pick files, upload the originals, check for an existing row
before writing one, then render the gallery at the size it draws, with each
image's space reserved.

    <!doctype html>
    <meta charset="utf-8" />
    <title>The wall</title>
    <input type="file" id="pick" accept="image/*" multiple />
    <p id="say"></p>
    <div id="wall"></div>
    <script type="module">
      import { apply, me, query, subscribe, upload }
        from './api/client.js'

      let pick = document.getElementById('pick')
      let wall = document.getElementById('wall')
      let say = (words) => document.getElementById('say').textContent = words
      let add = async (file) => {
        try {
          say(`sending ${file.name}…`)
          let sent = await upload(file)
          // Identical bytes are stored once; our photo rows are not.
          // Check before writing one, or the photo is shown twice.
          let [seen] = await query(`.photo.blob=${sent.eid}`)
          if (!seen) {
            await apply({ photo: { caption: file.name, blob: sent.eid } })
          }
          say('')
        } catch (e) {
          e.signIn ? location = e.signIn : say(e.message)
        }
      }

      pick.addEventListener('change', async () => {
        for (let file of pick.files) await add(file)
        pick.value = ''
      })

      // The photos and each image's size, in one subscription, redrawn on
      // every change — including one made on another device while this
      // page is open.
      subscribe('.photo|.image', (rows) => {
        let size = new Map(rows.filter((r) => r.image)
          .map((r) => [r.entity.eid, r.image]))
        wall.replaceChildren(...rows.filter((r) => r.photo).map((p) => {
          let img = document.createElement('img')
          img.src = `./api/blob/${p.photo.blob}?width=640`
          img.alt = p.photo.caption || ''
          img.loading = 'lazy'
          let box = size.get(p.photo.blob)
          if (box) { img.width = box.w; img.height = box.h }
          return img
        }))
      })

      // Show the input only to someone this app accepts a write from,
      // checked after the subscription starts rather than before it.
      let who = await me()
      if (!who.writes) {
        pick.remove()
        say(who.signIn ? 'Sign in to add a photo.' : 'Look only.')
      }
    </script>

The important line is the check before the write: when two visitors send the
identical image, the platform stores one blob and one `attachment` row, but a
`photo` row the app declares is a separate row, and two of them show as two
pictures in the gallery. The photos and their sizes come from one subscription,
so the page loads its data in one round trip and a photo added later arrives
with its size ([Performance](./speed.md)).

## Public files: `publish`

A **public file** is a file an app publishes at a path under its own URL. From
then on that URL serves the file to anyone, before the app's worker runs and
regardless of the app's `access`. So a private app can put a page on the public
web without writing any authentication of its own: a private blog editor
publishes its posts, a private notebook publishes one page for a friend.

    import { publicFiles, publish, unpublish } from './api/client.js'

    let page = new Blob([html], { type: 'text/html; charset=utf-8' })
    let post = await publish(page, 'posts/hello')  // at the path you choose
    let link = await publish(page)                 // at a new UUID path
    // each → {path, url, sha, mime, size}; url is where it answers
    await unpublish('posts/hello')                 // the app serves the path again
    let all = await publicFiles()                  // every file it published

- **A path** is from the app's root with no leading slash, in segments of
  letters, digits, `-`, `_` and single dots. It is never under `api/` or a
  segment starting with `_`, and never `index.html` at the root, which would be
  served instead of the app to its own members too. `posts/hello/index.html`
  answers at `posts/hello/`.
- **With no path**, the file goes to a new UUID path: a link known only to the
  people you give it to, and anyone holding it can pass it on.
- **Its type** is the Blob's, so a page goes in a Blob of `text/html`; with
  none, the path's extension decides. HTML pages include the error reporter.
  Signed-in visitors get the feedback pill. On the free plan, signed-out
  visitors see the “Made with yaks.app” badge.
- **Publishing the same path again replaces the file.** It is part of no
  release, so a deploy or a rollback never moves it.
- **Only the app's owners and editors publish**, as writing its files is theirs:
  never a visitor of an `open` app, a guest invited to the one app, or a
  sandboxed copy's page.
- **It is static**: the bytes as published, the same for everyone. To show newer
  rows, publish the page again. Its scripts run on the app's own address, so
  publish only what you would deploy.
- Published files count against the space's photos and files.

The HTTP endpoints, under the app's own `/api/`:

    PUT    ./api/public/<path>   the bytes, typed by their content-type
    POST   ./api/public          the same, at a new UUID path
    DELETE ./api/public/<path>
    GET    ./api/public          → [{path, url, sha, mime, size}]

### Blog publication

An app gets automatic blog publication by declaring `blog_publish`, `post` and
`posted` in its `vocab.json`, copied from
[@yaks/blog](https://github.com/yak-sh/yak/blob/main/packages/blog/vocab.json).
Set `"local": true` beside `$defs`, so the app keeps its posts in its own store.
Without it, an app in a space that already has a blog stores `post` and `posted`
in the other app, and neither blog publishes them correctly. A sandboxed app
cannot publish. The publisher reads the title and Markdown body from
`doc{title, body}`, and the slug, category and summary in
`post{slug, kind, summary}`. These rows are restricted to app editors. Add
`posted{at}` with the publication time to publish the article, index, Atom feed
and PNG link card under `blog/`. Editing a published row refreshes the files
without a deploy. Removing `posted{at}` unpublishes the article and card and
updates the index and feed. Removing the last one unpublishes those too. The
`blog/` paths are reserved for the publisher in apps that opt in. Preview writes
do not publish to the live app.

A post's `image` can name one of the app's own uploads, as `./api/blob/<eid>`.
The publisher serves it as a JPEG at `blog/<slug>.jpg` while the post is
published and removes it afterwards. It serves the upload's bytes unchanged, so
draw a photo again as a JPEG before uploading it, which leaves out the location
the camera recorded. `kind` is an optional label in the blog's own words.

Drawing a link card uses a few seconds of browser time, charged to the space's
AI budget. When the budget is spent, the article, index and feed are still
published and the card is tried again each day.

A row with `posted{at}` stays private until it has a valid slug, summary, title
and body. When two posted rows share a slug, the one posted first keeps the
address. The other posts publish either way.

## Limitations

- **Image sizes come in fixed widths.** `?width=` answers 240 to 2048 pixels
  (Image sizes, above), as WebP, for png, jpeg, gif, webp and avif, cropped to a
  region by `&crop=`. There is no other format.
- **No listing of the bucket.** `.attachment` is the listing of uploads, and
  bytes that no row names are not served at any address. Deleting an upload's
  content row puts it in recoverable trash (Deleting an upload, above), and
  erasing it removes the bytes for good (Erasing an upload, above).
- **No `image` for anything but png, jpeg, gif and webp** — a pdf, an svg or a
  heic uploads, but has no size recorded.
- **No progress events from `upload`.** It returns when it is done. The upload
  queue (Uploading files from a page, above) reports each file's accepted parts
  in `upload_parts{size, sent}`, so progress within a file comes from the queue.

The guide's map, with everything else an app can do, is at
<https://yaks.app/docs.md>.
