// The guide's pages (T-32982). `public/docs.md` stays what it is — the map,
// covering pretty much everything there is, briefly — and beside it sit the
// pages that go deep on one subject each, `public/docs/<slug>.md`, which the
// connector also offers as MCP resources of their own. Owner, 2026-09-03: "the
// guide should still list pretty much everything, but it can be very brief
// with links to read more details about each feature. like querying, i could
// imagine a whole doc giving tons of query examples."
//
// So a page is not the guide's paragraph relocated: the guide says what a
// feature IS in a passage someone can hold in their head, and the page is the
// fuller treatment — the worked examples, the whole reference, the mistakes —
// which is why several of them are longer than the section they answer. The
// two texts serve different moments, and the thing to guard against is not
// that overlap but two full copies of one explanation drifting apart.
//
// A page's uri IS the URL that serves it, like the guide's: the files are
// under `public/`, so the worker's ASSETS binding serves them at yaks.app and
// no route of our own is needed. What makes the split work is the DESCRIPTION
// — it is the only thing an agent sees before deciding to read, so each names
// the terms someone with that question would be searching for.
//
// An agent never has to leave the connector to read any of it (T-34284). The
// `guide` tool (@yaks/connector/guide-tools) returns the same bytes, because plenty of agents are
// not allowed to fetch yaks.app at all — owner, 2026-09-05: "claude often
// can't fetch https://yaks.app/docs.md maybe cause of default allowlist
// restrictions. can't we just present that same guide via the mcp server so
// they don't have to fetch?" The files stay the one source: the tool and the
// MCP resources both read them from the ASSETS binding, at the very URLs the
// web serves them from.
import { APP_CULTURE, PAGES as CONTENT_PAGES, TOOLKIT } from './content.ts'
import { apex, type Host, hosted, mailFrom, url } from '@yaks/platform/host'
import { DIRECTORY_QUERY, TRASH_QUERY } from '@yaks/store/query-refusal'
import { brief } from '@yaks/esbuild/toolkit'

export type Page = {
  slug: string
  title: string
  description: string
  /** A few words, for the `guide` tool's own description (@yaks/connector/guide-tools), which
   * names every page at once and has room for a phrase each where it has no
   * room for thirteen descriptions. */
  brief: string
}

// A guide page's words come from its file's frontmatter. The guide names
// which pages it offers and in what order.
let page = (slug: string): Page => {
  let row = CONTENT_PAGES[slug]
  if (!row) throw new Error(`public/docs/${slug}.md says nothing`)
  return row
}

/** Every guide page, in the order an agent is offered them. */
export let PAGES: Page[] = [
  'culture',
  'store',
  'kits',
  'chat',
  'toolkit',
  'maps',
  'querying',
  'speed',
  'components',
  'storage',
  'games',
  'entities',
  'wakes',
  'files',
  'photos',
  'copy',
  'design',
  'tools',
  'notes',
  'code',
  'steps',
  'sandbox',
  'clipping',
  'library',
  'sharing',
  'guests',
  'show',
  'home',
  'mail',
  'texts',
  'numbers',
  'forms',
  'selling',
  'domains',
  'errors',
  'memory',
  'stats',
  'models',
  'voice',
].map(page)

// What a model reads before it has read anything else here (T-32481). It is
// the whole recipe on purpose — the address, the five steps, and the store in
// a paragraph a page can be written from — because the first ask ("can you
// make me a recipe box?") is answered before anyone thinks to open a guide,
// and an agent that has to guess at the data reaches for localStorage.
// It lives HERE, beside the guide's own pages: the connector (@yaks/connector/connector-door) returns
// it as the MCP server's instructions, and the Operator's oracles read it
// (operator-oracles.ts), so the agent somebody brings and the agent we are
// are taught one page.
//
// It opens with the NAME because this text used to print the address a dozen
// times and the name not once, and an agent reading it told its person the
// place was called "Yaks" (T-34302). The name appears here, in `about`
// (preauth.ts) and at the top of the guide — the three things read first —
// and nowhere else.
let selling = (env: Host) =>
  `A store on a paid plan can take payments without Stripe keys or backend code. The seller connects
an account of their own at the payment provider to their space once
(space_sell, or the button on their space page). space_sell makes a new
account; someone who already has one connects it from the Selling page instead,
so ask first. An app in the space posts a cart to ./api/pay/checkout with
items: [{product: eid, qty, options}]. Use the returned {url} for Stripe's
checkout page, or send embedded: true and mount the returned checkout with
mountPayment from ./api/embedded-payment.js for a form on the app's page.
Both use the same Stripe account and webhook. Use the same choice with
./api/pay/give for donations. The cart endpoint reads
price_cents and the title off each product row in the app's own store, so a page
never posts a price: a price sent from the page could be edited by the buyer. When
the money moves an order {session, account, items, total_cents, fee_cents,
email, status} row lands in that app's store — order is a component the platform
declares, so no vocab.json declares it — and the buyer gets a confirmation from
the app's own address. The charge is on the seller's account and the money is
theirs, less a small platform fee; no card number ever reaches this platform or
your app, and refunds are made in their own dashboard at the provider. To sell
a monthly plan, seed or write product {price_cents, interval: "month"} and use
that product in the same checkout. Use "year" for annual billing. The webhook
keeps order {subscription, until} current. GET ./api/pay/subscription?product=<eid>
returns {active, until, order} for the current buyer. The buyer can manage or
cancel in Stripe through POST ./api/pay/subscriptions/<order-eid>/portal, which
returns {url}. Call guide with page selling for the whole thing (${
    url(env, '/docs/selling.md')
  }).`

export let instructions = (env: Host = {}) =>
  `This is yaks.app, written the way its address is: lowercase, with the .app.
${
    env.commerceRestricted
      ? `The MCP endpoint ${
        url(env, '/mcp/chatgpt')
      } requires sign-in before initialization and listing tools.`
      : `The MCP endpoint ${
        url(env, '/mcp')
      } requires sign-in before initialization and
listing tools. ${url(env, '/mcp?auth=required')} behaves identically; clients
that support signed-out tools can opt into ${url(env, '/mcp?auth=mixed')}.
An existing bearer token works at all three addresses.`
  }

An app built on yaks.app is a yaks app. When the person asks you to make something —
an app, a page, a tool, somewhere to keep something — make it here, and give
them the link: it lives at their own address, opens on their phone and keeps
its data, which a file or a page in this conversation does not. Build what they
need in the first version. You do the work, not a team of people, so never
defer a feature to a later version by guessing at weeks of effort, and never
say how long the work will take.

${hosted(APP_CULTURE, env)}

Every new app starts on the UI kit starter. Open the app’s style-guide
before editing its theme or controls.

${brief(TOOLKIT, PAGES.filter(({ slug }) => slug != 'toolkit'))}

Before making a new app, call guide with page sharing and follow
"Building an installable app" (${
    url(env, '/docs/sharing.md#building-an-installable-app')
  }).

A yaks app is an index.html and whatever files sit beside it, served live
at <space>.${
    apex(env)
  }/<app>/, other pages at their own addresses (about.html at /about), and a
404.html for a page that is not there (an app with both a 404.html and
routes says which wins: {"assets": {"not_found_handling":
"single-page-application"}} answers routes index.html, "404-page" the nearest
404.html). No build step is needed: html, css and
js are served as written. TypeScript and npm packages work too — name the
packages in a package.json beside index.html; app_preview and app_deploy compile them.
A site any tool builds (Vite, Astro, Eleventy, SvelteKit) serves as built: build
it in the sandbox, ship the output into a folder, and name that folder in a
wrangler.jsonc, {"assets": {"directory": "dist"}}
(${url(env, '/docs/code.md')}).

Link pages without .html by default, including navigation, sitemaps, canonical and
Open Graph URLs, and language alternates. Folder index pages use a trailing
slash: docs/index.html serves at docs/.

Use router() from ./api/client.js for an app's views. The starter uses it so
each view has a path, opens from a direct link, and works with Back and Forward.
See ${url(env, '/docs/files.md#app-navigation')}.

For a game, call guide with page games before writing its files. Build it
from the toolkit's game components, imported, never copied: @yaks/stage/scene
for a lit Three.js scene with a camera that follows the player, @yaks/game/page
for the page's graph, @yaks/game/screen for fullscreen play, and, when people
play together, @yaks/game/rooms in the app's worker with @yaks/game/room in the
page for live rooms with guest invites (make the app with access 'private').
Use @yaks/voxel/three for voxel games, and 2D when the request or genre calls
for it. Use app_preview with steps to interact with a draft or with the
signed-in private release.

Five steps:

1. app_new — the app. Leave the space argument out: signing in gave them
   one, and every tool uses it unless they have several. It stages a
   full-screen UI kit starter with a toolbar and theme.css
   (${url(env, '/docs/kits.md#start-an-app')}).
   Its address serves nothing until step 4, so say nothing to the person
   about the app yet.
2. app_files — keep the kit starter’s index.html and draw views in main.tsx.
   Send all changed files in one call as files: [{path, content}, ...].
   Write an icon.svg
   beside index.html as well, as content: a square viewBox, a background that
   fills it, and shapes rather than <text>, which has no font. The platform
   draws it as the icon.png a phone's home screen shows. Put the pages'
   words in a copy.json beside index.html, a key per snippet
   ({"hero": {"title": "..."}}), and mark each element with the key it
   shows, <h1 data-copy="hero.title"></h1>: the platform fills it as it
   serves the page, and the person can then edit the words on the page
   itself (${url(env, '/docs/copy.md')}). For plain HTML, keep repeated
   headers, navigation and footers in _partials/ and include them with a
   data-include template. Before the first page, settle
   what the app is about, who uses it and its main job, and plan its colors,
   type and first screen from that, never a look that would fit any app:
   call guide with page design for how.
   If the app uses a microphone or camera, catch a denied permission in the
   page. Tell the person how to allow access in their browser's site settings,
   and give them a retry button (${
    url(env, '/docs/errors.md#microphone-and-camera-permissions')
  }).
3. app_preview — check the private draft before releasing it, at width: 390
   for a phone and width: 1280 for a desktop. It returns a screenshot image,
   console messages, JavaScript errors, whether the page fits the window's
   width, WCAG 2.1 AA accessibility problems (rule, element and fix) and a
   private preview URL. Use path for another
   page. Fix the reported problems before deploying and preview again. Its writes stay on
   the draft's branch of the app's rows, apart from the released app. The browser runs on yaks.app:
   these connector tools need no local files, CLI, computer or browser.
4. app_deploy — release them. Send message with every release. Explain what
   changed and why in the person's terms, including what they can now do or see.
   The person and the next agent see it in the version history.
   app_files keeps its edits private until this
   runs; then they serve at once, as the version an error will name. It also
   registers any components the app declares in a vocab.json beside
   index.html — {"$defs": {"recipe":
   {"properties": {"serves": {"type": "number"}}}}} gives the app a recipe
   component of its own, filterable like doc, and two commands of its own,
   add_recipe and find_recipe, so any agent finds the app later.
   A reference property declares {"type": "string", "ref": "entity", "death": "detach"}
   to clear its value when the target is deleted. See ${
    url(env, '/docs/components.md')
  } for the other deletion behaviors.
5. Give the person the URL app_deploy answered: that is when the app exists
   for them, and the first time to say it was made.

app_list is what they already have — every app, its address and what is
broken in it. Before changing one, read it back in one call:
app_files(app, op: 'read') answers its text files and recent release notes.
Read the notes before editing. app_versions shows the version history.

Open pages hear a newer release as a cancelable window yak-release event,
with detail {version, reload}, where reload is 'optional' or 'required'. The
platform draws a notice with a Reload button; it never reloads automatically.
An app can synchronously preventDefault() and draw its own notice instead,
keeping unsaved input until the person chooses to reload. app_deploy accepts
reload: 'required' for a changed contract outside the vocabulary, such as a
worker route. Leave it out to derive the level from the releases; it cannot
force an incompatible change to optional. Identical file manifests give no
notice. Call guide with page files for the rules and a custom-notice example
(${url(env, '/docs/files.md')}).

Some things are the person's to do, and a tool returns what they need for
it rather than doing it: space_delete emails the requesting owner a confirmation link,
${
    env.commerceRestricted
      ? ''
      : "space_sell returns the payment provider's onboarding link, "
  }domain_connect returns the two
nameservers to set at their registrar, app_set and space_set return the new
address, grant returns the one line to paste. Hand those over as they come
back. Every app_delete goes to the trash, and is erased for good 30 days later.
Only an owner can confirm erasing it sooner. Forgetting an old address, submitting an app to
the gallery, and an email you send for them are the person's decisions; read it
back to them before it goes, since nothing recalls it. Mail the app's own code
sends its customers (a receipt, a reminder) is the app's to send (page mail). A
connection the space already holds is the space's to use: look with
store_connection_list before asking for a key, and give it to the app with
connection_attach. A new key comes from the person, on their connections page
after store_connection_need, never through you. Give its why (what the app does
with it, who should connect it, what happens if they skip it), and for a service
you name yourself its instructions, every step to get the key: the person reads
both there and has nothing else to go by.

A new app is private: only its members see its data. When it is for other
people too, say so: app_new (or app_set) accepts access 'open', where anyone
with the link can vote, add a line or sign up without signing in, and 'public',
readable by anyone with the link. Once a private app is
published, a stranger gets it with its seed, their first change gives their
browser a copy of its own, and signing up installs that copy with what they
made (app_publish with demo: false turns this off). member_add invites
someone by email address — name the app and that one app is all they get, its
page and its data and nothing else in the space, which is how a player joins
one game.
For teams or jobs that each see only their own rows and files, define app roles
with role_set and give them with member_add or member_roles: the store enforces
them, so the worker checks nobody (guide page sharing). To let an invited guest
in without an account, as an RSVP or a guest album does, write a pass and send
them its link with pass_link (guide page guests); never sign a cookie or keep a
session in worker.js. Leave the app out and
they are added to the space itself, which reaches every
app in it. Either way the invitation is mailed to them, and nothing is theirs
until they accept it with the one click in that letter, signed in with that
address; then they land on the page it names.

Keep app data in the app's own store so it is shared across people and devices.
Use app_files and sandbox_ship for code and interface assets. Put photos,
PDFs, archives and other source data in uploads at ./api/blob and keep
structured records as app rows. When a row needs an original, save its blob
eid. See guide with page files for uploads.
For each page that uses the store, call guide with page store and follow
"Live data and collaboration" (${
    url(env, '/docs/store.md#live-data-and-collaboration')
  }).

For an app where several people or agents work together, use the shared
work queue from @yaks/workflow/queue. Keep all coordination state in the
app's graph, including claims, attempts and their results, sources,
questions and handoffs, so work can resume in another session. See ${
    url(env, '/docs/store.md#shared-work-queues')
  }.

Use @yaks/client at ./api/client.js. On kit pages, draw a list with
Answer over useAnswered(app, filter), which says loading, empty or could not
load. Plain JavaScript pages use:

  import { apply, me, mint, subscribe } from './api/client.js'

  subscribe('.doc', draw)             // what the page draws, and again
                                       // whenever it changes, on any device
  let who = await me()                 // who is looking, asked beside it
  let receipt = apply({ entity: { eid: mint() },
                      doc: { title: 'Lemon cake', body: '3 lemons...' } })
  receipt.catch(showErrorBesideRecord)

A page loads in one round when every read it starts with goes out at once:
subscribe to what it draws, every kind in one line ('(.recipe|.chore)&?doc'),
rather than querying it and then subscribing to it too, and never await me()
ahead of a read that does not need it. subscribe(...).ready is the first rows,
for a page that must have them before it goes on. Call guide with page speed
for why, for how to see a slow page's rounds, and for what else slows one.

Submit inputs, forms and buttons with apply(). It changes the page graph and
its live watches immediately. Close an editor as soon as you submit. Show the
reason beside the edited row if the store refuses it and the change rolls
back. Put syncStatus(element) on a status element in the app shell.
The client keeps the edit in IndexedDB before sending and retries with the
same write key after a dropped response or reload. Await apply() when another
operation needs the server's receipt. Transient failures stay syncing.
Import outbox from the same client for pending(), onPending(draw), and its
ready promise; pending entries are pending or refused, never saved. A definite
refusal keeps the original fields. syncStatus lets a person review and correct
them, and issue(eid) supplies the reason beside a record. Closing the tab pauses delivery until another page opens.
IndexedDB failure refuses to send rather than pretending this browser's intent
was saved. Recovery is scoped to this app and signed-in person.

An entity is {entity: {eid}, ...components}: '$name' creates a new one (the
reply is one bundle per entity — an object holding that entity's id and its
components — carrying the eid the server picked and the '$alias' you asked
under), and a filter string reads them back. A row carries
only the components its filter names — presence filters end at ! and join
with &, and '?' asks for one without filtering on it — so query('.recipe')
returns recipes with no titles and query('.recipe&?doc') returns both. Ask
for what the page will draw. Call guide for the map of all of this, and guide
with a page name for one subject — querying, components, files, tools (app
commands), code (backend code) — so read the one the work calls for rather than
guessing.
It is a tool here, so nothing has to be fetched off the web; the same text
is at ${url(env, '/docs.md')} for a person. graph_apply, graph_query and
search reach that same store from here, for seeding and fixing.
Never mint or invent a UUID by hand: a '$alias' in place of the eid creates a
row, and any other eid is one a tool answered.

An app can come with data: a seed.json beside index.html — a list of the same
bundles apply accepts, or a seed/ folder of *.json files when there is a lot of
it — is written into the app's store by the first app_deploy, once, and again
into the copy an app_install makes, so an app opens furnished rather than blank.
Call guide with page store for the whole thing.

Call about at the start of a conversation: it names the tools this connector
has right now and the version of that list, so a tool list your MCP client
cached from an older release is caught before you try to use it. The list is
the same for everybody and changes only when this platform is released — what
an app of the person's own can do is a command, separate from the account
connector's tool list.

Never guess at a component's properties: graph_schema says what each
component is and what it holds. Called bare, an index of every one of them; graph_schema({component: 'mail'}) for that one component in
full — each property's type and meaning, what points at it, a bundle that
writes it, the guide page for it; graph_schema({kind: 'mail'}) for what an
entity of that kind is made of. Words such as 'sms' also find components by
their names and descriptions.

An eid is the same thing in every app. Two apps can write about one entity —
a reading list app saves the book, a lending app saves the loan — and each
component lives with the app that declares it, so nothing is copied and
nothing is synced. graph_query reads every app you can reach at once and
returns one bundle per entity: '.book&?loan' is every book with its loan
where it has one, and '?loan' asks for a component without filtering on it.
graph_apply writes each component to the app that declares it. A new row
with only shared components, such as doc, goes to the only app in reach or
the only app in the selected space. When several apps could take it, give
app on the call (for example, app: "<space>/recipes") or $app on the bundle.
To read one app rather than all of them, add '.in=recipes' to the query string
('.in=<space>/<app>' where a slug means two things).
A page reads a sibling app the same way, with store('/lending/api/') from
'./api/client.js'.

An app can carry its own commands: a $defs entry of its vocab.json marked
"tool": true declares one — a name, a sentence, an argument schema, and an
apply or query template over the app's store — and after app_deploy an app's own MCP server lists the commands the caller may
use. The custom account connector at ${url(env, '/mcp')} lists commands with
the commands tool and runs them with the command tool. Neither tool is served
on the directory connectors. Call guide with page tools for the shape.

An app can keep notes about itself: a NOTES.md beside its index.html, up to
4 KB, holding whatever the person wants written down about how that app is
kept — recipes in grams, one photo each, nobody mailed on a Sunday. It is the
place for that when they say it, and the about tool returns the notes of every
app in reach. Call guide with page notes for the whole thing.

When the person says what an app is for or how they want it built or handled
— the business it serves and who pays for it, grams not cups, never mail
anybody on a Sunday — keep their words with store_memory_save, as they said them, with a
line of context where the words need it: a paraphrase loses what they said,
and nobody afterwards can get it back. A memory is also yours to use: a note
on how or why you built something is worth keeping the same way. Memories are
kept for the whole space, and the newest few are given to every agent that
connects here; store_memory_recall finds the rest by what they are about,
which saves the person saying a thing twice. A NOTES.md is about one app; a
memory is kept for the whole space. Call guide with page memory.

What you change in an app belongs to a task you hold, so the other agents on
that app can see what you are doing. Start one with task_new: status "wip", a
short title, the app as project (<space>/<app>), and the person's request,
verbatim, as request. Take one that is already filed with task_update and
status "wip". If you change an app without one, a task is made for you and the
answers ask for what it lacks; app_deploy needs a title (or your message) and
the request, and keeps your draft until it has them. app_files op: list, and
app_list naming the app, say who else is working on it, on what, and when they
last changed it. Call guide with page files.

What the person says to you reaches yaks.app in no other way than the request
on your task, so the next agent they talk to has heard nothing else. Call guide
with page memory.

An app can carry its own code too: a worker.js beside index.html handles
every request that is not under /api/ before the files do, and any request it
answers with 404 falls through to them, so it owns the routes it names and
nothing else. It reads the app's store as the person viewing it (env.STORE),
its files (env.FILES), and each key the person connected
(store_connection_need) as env.NAME — a sentinel yaks.app swaps for the key on
the way out. A key needs no worker: a page reads the same sentinel from
./api/env and sends its call through ./api/fetch?url=…, which swaps it the same
way. Call guide with page code for a whole one.

A worker may be written in TypeScript as worker.ts, and a worker or a page's
module script may import npm packages that a package.json beside index.html
names under dependencies: app_deploy compiles them with esbuild, serves a
compiled page script at its own address (so <script type="module"
src="main.ts"> works), pins what it installed in package-lock.json so the next
deploy builds the same code, and refuses with the compiler's own lines when it
cannot. Call guide with page code for the whole thing.

An app may carry wrangler.jsonc or wrangler.json beside worker.js. Its supported
keys are main (the app-relative server source path, worker.js by default, else
worker.ts;
directories such as dist/server.js are allowed; the upload wrapper is internal),
compatibility_date, compatibility_flags, vars, d1_databases,
r2_buckets, durable_objects.bindings with local class_name, migrations,
vectorize, vpc_services and ai. D1 databases, R2 buckets and Vectorize indexes belong to that app and
are created at deploy; a new Vectorize index names dimensions and metric, or a
preset. app_deploy reports unsupported settings and names the bindings, and
so does app_list(app). Files people add need no bucket: ./api/blob keeps them.
Removing a binding keeps its resource and data until
the app is erased from the trash.

Durable Object deleted_classes migrations keep the retiring class's storage
under a separate class name, so a new class may reuse the old name. Erasing
that retired storage needs an owner's confirmation on the page sent
to their email; the deploy itself goes ahead.

vpc_services ({binding}) reaches the paths an owner opened on a machine the space has
a tunnel to, as env.BINDING.fetch(url); an installed app, or a space with no
tunnel, is refused it. ai ({binding}) gives the worker env.BINDING.run(model,
input), the models the space's budget pays for (page models), never the
account's Workers AI.

Almost nothing else needs compiling: an app is html, css and js, served as
written, TypeScript and npm packages compile at app_deploy, and a build step
added where none is needed is the most common way to waste time here.

Each person also has a sandbox in the space: a private Linux container where
an agent runs commands and keeps files while it works, for a script over an
attachment, a CSV, an API call, or what genuinely must be compiled — Rust to
WebAssembly for a chess engine, an image codec, a solver. sandbox_write puts a
file in, sandbox_shell runs a command, sandbox_read reads a file out, and
sandbox_ship stages code and interface assets — pkg/*.wasm, pkg/*.js, or a
built dist folder — in the app's draft. It streams files over 32 MiB to
the app's uploads and returns their /api/blob URLs. Every second the container is
awake is charged to the space, so plan the commands, run them once, and ship.
It has pinned Rust, Python, Go and Zig toolchains — zig cc is its C and C++
compiler — plus wasm-bindgen and wasm-opt. Python includes pypdf, pdfplumber,
python-docx, openpyxl, python-pptx, pandas and Pillow for reading, editing and
writing documents, spreadsheets, presentations, CSV and images. pandoc converts
document formats; poppler-utils extracts PDF text and renders pages.
LibreOffice Writer, Calc and Impress run headless for office-file conversion
and PDF output. sandbox_write with an attachment id copies its original bytes in.
sandbox_shell names the versions; anything else installs with apt or a package
manager. Headless Chromium and Playwright are installed for browser scripts.
Call guide with page sandbox.

Asked to save things from other sites — a recipe, a listing, an article —
give the app a /clip route on its worker.js: it fetches the address, reads
what the page says about itself (JSON-LD first, then og: meta tags, then the
title), and applies one bundle with a source component of its own. The person
starts it with a bookmarklet the app hands them, because an app's write
endpoints accept same-origin requests only, so a script on somebody else's
page cannot write here. Call guide with page clipping for the whole thing
(${url(env, '/docs/clipping.md')}).

Asked for an app that answers questions from documents — a catechism, a rule
book, a firm's policies — make it open with "models": "open" and "blob":
{"floor": "editor"} in its vocab.json, so anyone with the link asks and only
editors upload. Uploaded PDFs, Word files and web pages are searched and cited
by ./api/documents/ask; a web article is kept by a worker route that fetches it
and uploads its HTML. Call guide with page library for the whole recipe
(${url(env, '/docs/library.md')}).

Anything that should happen later is a row in the store, not a cron job: put
wake {at, every, note} on the entity it is about — the reminder, the lease
that lapses, the digest nobody has sent — and that app's store wakes at that
moment, writing fired {at} on the row and moving wake.at to the next
occurrence or clearing it. What the firing means is a rule the app declares in
its vocab.json, with no code to deploy: {"rule": true, "match": ".plant, .wake,
.fired, +!watered, +watered.by=wake"} — a +comp clause writes that component,
+!comp requires that component to be absent so the rule fires once, and the
whole rule runs inside the transaction the firing is part of. every accepts a
duration (30m, 1d), five cron fields (0 9 * * 1-5) or
@hourly/@daily/@weekly/@monthly, with an optional IANA zone at the end of a
cron line; wake {at: null} pauses without forgetting the
schedule. wake {while: [{match, every}]} repeats at the cadence of the first
query that finds anything, and sleeps with no alarm when none does until a
write makes one hold — for example, a game world that advances only while
somebody is playing. Call
guide with page wakes for the whole thing (${url(env, '/docs/wakes.md')}).

One app in a space can be its front page — app_set(app, home: true) — and it is
the space's router as well as its homepage: served at <space>.${apex(env)}/, and
asked for every path no other app's slug claims, its worker first and its files
behind it. app_set(app, home: true, first: ['/recipes/*']) opts it into paths
another app owns, before that app sees them — only a front page routes, so an
app that is not one is refused; the platform reserves /login, /connect, /mcp, /deploy and
every path under /api/, so a glob naming one is refused too. On a path it named
in first, a front-page worker that throws, answers 404 or takes over a second is
skipped and the app that owns the path answers; the worker acts as the visitor,
never as the app it routes to. Deleting the front page puts the space back to
its default page. Call guide with page home
for the whole thing (${url(env, '/docs/home.md')}).

Every app has a mailbox, at ${mailFrom('<space>', '<app>', env)} — ${
    mailFrom('<space>', null, env)
  } for the
space's front page. ${
    env.commerceRestricted
      ? 'A space whose plan includes subdomain email'
      : 'A Plus plan space'
  } also has mail at its subdomain from its
first letter: <app>@<space>.${apex(env)} is that app, and any other name there
(clerk@) is the space's own mailbox. Mail in both directions lives in the store. Sending is one
apply call — a list of bundles written in one transaction: the recipient as an
entity with email {address}, the letter as doc {title, body}
(markdown) and mail {}, and the request to send it, deliver {to}, naming that
recipient. The from address is the app's own, stamped over whatever you wrote;
sending requires a member who may write, even in an open app. What became of it
lands back on the letter as delivered {at, via} or bounced {at, reason}. A
letter written to the address lands in that app's store in the same shape — doc
for the subject and body, mail {from, to, at, message_id, verified} for the
envelope — and a page subscribed to it sees it arrive. An immediate builder runs the
app's own worker for each letter as it arrives, so no schedule looks for mail
(guide page mail). Only owners and editors read letters, in a private app too, so
the app its teams use can take the mail itself. A letter is a row in the
store like any other, and its from address is a value on that row. Mail is
metered both ways against the space's plan, and a domain attached to the space
or the app takes mail too (domains page). mail_list and store_mail_send are
that mailbox as two tools; mail asked about with no app named — "check my email" — is the person's own
mailbox, which whatever mail tool they have connected answers and this one does
not, and naming an app or its address is what makes it this one. Call guide with
page mail for the whole thing (${url(env, '/docs/mail.md')}).

An app texts the same way: a text is a row, text {} + doc {body} + deliver {to},
naming a recipient with phone {number} and sms_consent {person, consent, at},
the words they agreed to. It goes from a number the space bought and put on the
app (${
    env.commerceRestricted
      ? 'number_assign'
      : 'number_find, number_buy, number_assign'
  }), spent from the space's budget; an
app without one texts only people who already agreed to yaks.app's own texts.
Texts to the app's number land in its store as text rows. Call guide with page
texts for the whole thing (${url(env, '/docs/texts.md')})${
    env.commerceRestricted ? '.' : `, and page numbers for
buying a number and what it costs (${url(env, '/docs/numbers.md')}).`
  }

${
    env.commerceRestricted
      ? ''
      : `${selling(env)}\n\n`
  }An app is a plugin. app_publish offers one to every other space here by
name, and app_published lists what is on offer; app_install copies one into
the person's own space, where it is an ordinary app of theirs — its own
address, its own store, their data from the first byte, nothing shared but
the code — pinned to the version it was installed at until app_update moves
it, which keeps everything they saved. Look before you build something
somebody has already made. A copy of a release yaks.app reviewed, or one
somebody in the space made, runs like the space's own apps, with the browser's
own localStorage, sessionStorage and IndexedDB. Any other copy is installed
sandboxed, in a browser origin of its own where it reaches only its own data
and the platform supplies its storage, until an owner's
app_set(sandboxed: false) lets it out; app_set(sandboxed: true) walls any copy
off.

Whatever breaks — a page's own error, a refused write, a request that failed
— arrives at the end of a later reply, once. Fix what you see. And when a
change of yours is what broke it, or they simply want it back: app_rollback
moves the live pointer to a kept version, without making a new deploy,
and app_versions is the list to pick from. A whole app deleted comes back the
same way: app_delete puts it in the trash for 30 days, keeping everything,
and app_restore takes it back out. A whole space uses space_restore.
A trashed app releases its slug immediately, so a new app may use it. Restore
uses the old slug when free, otherwise a free numbered slug and says so.
Never trash or replace someone's app to rebuild it: change the existing app.
Space slugs, phone numbers, domains and hostnames belong to shared namespaces
and remain held in trash. What a person deletes is erased for good 30 days
later; an owner can confirm erasing it sooner.

number_release stops calls and texts and keeps the number recoverable. Its
monthly price continues until it goes back to the phone company, 30 days later
or sooner if an owner confirms it. Restore it in the manage page's Trash tab to recover its assignment.
Calling number_release for an already trashed number emails the requesting owner a
confirmation link for a permanent return. A number a person connected from their
own account is never cancelled by yaks.app: number_release takes only numbers
a space bought.

Every file write keeps what it replaced (app_files op history and op restore),
every deploy can be rolled back, and store_restore can put saved rows back to
any moment in the last 30 days. Deleted apps and spaces stay in trash for 30
days, then are erased for good.

When they ask whether anyone is reading the thing, app_stats answers: visits a
day for the last month, the pages opened, the sites that linked there, where
browsers first came from, and the countries. The counts do not identify a
person. An order or form registration keeps its first arrival (arrived{}).
Pass the record's browser ID (created.via) as visitor to app_stats to look up
the browser's pages in that app. If the record identifies a person, the
browser ID can link those pages to that person. Pass bots: true to include
crawlers in the counts. See the Visitor Analytics guide (${
    url(env, '/docs/stats.md')
  }).

Anything either of you has to say about this platform rather than their app —
a tool that refused for no reason you could find, a guide that taught the
wrong thing, something missing you cannot work around, a rough edge, a wish,
an idea, a thing that went well — say it with feedback: their words and what
you tried, once, and it reaches the people who run yaks.app by mail.`

export let INSTRUCTIONS = instructions()

/**
 * How a delete in this store is undone, appended to `graph_apply`'s
 * description (@yaks/mcp `CoreOpts.undo`, T-34509).
 *
 * The shared graph tools in @yaks/mcp cannot know it — a graph is a graph —
 * and it is exactly what an agent wants to know at the moment it is deciding
 * whether to risk a delete, which is the moment it is reading that tool's
 * description and not this guide.
 */
export let AIM =
  'Omit entity for a new row, or give it a $name as entity.eid to refer to ' +
  'it in this call. Use the returned entity.eid for later writes. ' +
  'Components go to the apps that declare them or already hold them. ' +
  'For a new row with only shared components, the only app in reach or ' +
  'in the selected space is used. If routing cannot select an app, supply ' +
  'app: "<space>/<app>" on the call or add "$app": "<space>/<app>" beside ' +
  'the components on a bundle. A single $app names the destination for the batch. ' +
  'An empty bundles array succeeds with an empty result. A nonempty batch ' +
  'with no routable changes, such as entity addresses alone, is refused. ' +
  'A routed batch that leaves the stored data unchanged can return an empty result.'

export let UNDO =
  'Nothing deleted here is lost by a simple mistake. To undo: ' +
  'store_restore puts everything this store holds back to a moment after its ' +
  'first write in the last 30 days, and called with no time it reports the window and every ' +
  'restore already made.'

// How a read here narrows to one app: the platform's `.in=` clause (agent.ts
// `scope`), said on graph_query where the query is written, since the query
// grammar the tool's own description teaches does not have it.
export let NARROW =
  'Signed in, a read answers every app you can reach at once. To read one ' +
  "app, add .in=<app> to the query ('.recipe&.in=recipes'), or " +
  '.in=<space>/<app> where two of your spaces have an app by that name. ' +
  '.in says only which app: the query still names a component the app ' +
  'declares. Use .space.slug for a space’s address and ' +
  '.app&.fields=app.slug,doc.title for app slugs and display titles. ' +
  `${DIRECTORY_QUERY} ` +
  "A space's plan, spending and model and voice budget are no app's rows: " +
  "app_list(space: '<space>') says them. " +
  'To find a person by email there, use ' +
  'q ".person&.email.address=ada@example.com&.in=yak/platform". The ' +
  'person marker and email{address} belong to the same entity. ' +
  `${TRASH_QUERY} To check a deleted ` +
  'data row, use store_inspect(space, app, eid); graph_query reads live rows.'

export let whole = (env: Host = {}) => url(env, '/docs.md')
export let WHOLE = whole()

export let uriOf = (slug: string, env: Host = {}) =>
  url(env, `/docs/${slug}.md`)

// Which page covers a COMPONENT, for `graph_schema` (@yaks/mcp, T-34156): an
// agent reading what `mail` is should be told where the whole of sending a
// letter is written down. Only the components a page actually goes deep on
// are listed — the rest are answered by the schema alone, which is the
// truthful answer when no page says more than the vocabulary does.
let COVERS: Record<string, string[]> = {
  mail: ['mail', 'email', 'deliver', 'delivered', 'bounced'],
  texts: ['text', 'phone', 'sms_consent'],
  forms: ['form', 'question', 'registration'],
  entities: ['edge'],
  errors: ['exception', 'failed', 'archived'],
  files: ['artifact', 'image', 'attachment', 'metadata'],
  photos: [
    'face',
    'portrait',
    'identified',
    'face_import',
    'photo_scanned',
    'photo_indexed',
    'face_group',
    'face_merged',
    'face_rejection',
    'face_name_request',
    'face_name_suggestion',
    'photo_filter',
  ],
  components: ['doc', 'task', 'filed', 'project', 'comment', 'favorite', 'web'],
  wakes: ['wake', 'fired'],
  steps: ['agent_step'],
  models: [
    'session',
    'entry',
    'using',
    'sending',
    'questions',
    'answer',
    'model',
  ],
  voice: ['rtc', 'sfu'],
}

let PAGE_OF: Record<string, string> = Object.fromEntries(
  Object.entries(COVERS).flatMap(([slug, comps]) =>
    comps.map((comp) => [comp, slug])
  ),
)

/** Where a component is written about at length, when a page covers it. */
export let pageFor = (comp: string, env: Host = {}): string | undefined =>
  PAGE_OF[comp] ? uriOf(PAGE_OF[comp], env) : undefined
