# Building a yaks app

The platform is yaks.app, written the way its address is: lowercase, with the
`.app`. An app built on yaks.app is a yaks app.

Before building, read the yaks app standard in `guide` with `page: 'culture'`.
<https://yaks.app/docs/culture.md>

A yaks app is an `index.html` and whatever files sit beside it, served live at
`<space>.yaks.app/<app>/`. No build step is needed: what you write is what the
browser gets, except TypeScript and npm imports, which `app_deploy` compiles.
Every other HTML file is a page at its own address, and a site any tool builds
serves as built from a folder of the app
([code](https://yaks.app/docs/code.md)). Every app comes with its own store, a
graph of entities, and a small client for reading and writing it from the page.
Apps in the same space can work with one entity across those stores.

Give each app view a URL with `router()` from `./api/client.js`. The starter
uses it for in-app links, Back and Forward, scroll restoration and direct links.
See [App navigation](https://yaks.app/docs/files.md#app-navigation).

For interactive apps, use the default `app_new` starter and draw views in
`main.tsx` from the [shared UI kit](https://yaks.app/docs/kits.md). The kit's
look is what the app asks for: its page module calls `wearStock()` from
`@yaks/ui/stock`, and yaks.app adds no CSS to a page. A look of its own is its
theme: tokens in `theme.css`, checked on its `style-guide`. Follow
[Building an installable app](https://yaks.app/docs/sharing.md#building-an-installable-app)
when making a new app.

Whichever starter an app began from, or none, it builds with the kit, every
`@yaks` package and every feature of the platform: a `package.json` naming a
package as `"platform"` imports it.

Deeper: <https://yaks.app/docs/toolkit.md> — every part of the kit, every
package and every feature, a line each.

Make one with `app_new`, write files with `app_files` (the whole set in one
call, as `files: [{path, content}, ...]`), and check the private draft with
`app_preview(app, width: 390)` and `app_preview(app, width: 2560)`. Each call
returns a screenshot, the page's console messages and JavaScript errors, WCAG
2.1 AA accessibility problems with their rule, element and fix, and a private
preview URL. The browser runs on yaks.app; use these connector tools directly
without a local checkout, shell or browser. Fix the reported accessibility
problems and other issues, then release with `app_deploy`. Send a `message` with
every release. In the person's terms, explain what changed, why, and what they
can now do or see. Give them the released URL.

A change to an app that is already live, a redesign included, is a draft of that
app: `app_files` writes on it open the draft, `app_preview` shows it while the
live app keeps serving, and `app_deploy` releases it. `app_new` is for a new
thing. Hold a task before you change an app, and see who else is working on it
([Working beside other agents](https://yaks.app/docs/files.md#working-beside-other-agents)).
Before editing an existing app, read the recent release notes returned by
`app_files` with `op: 'read'` or `op: 'list'`. `app_versions` shows the version
history.

The person can also make or update one without you: the drop zone on their
space's own page accepts a `.zip` of an app's files, or a single `index.html`.

This page is the map. Each section says what a subject is and names the page
that covers it; the pages are the reference. Add `.md` to any page's address for
the markdown an assistant reads.

## Frontend Data

Follow
[Live data and collaboration](https://yaks.app/docs/store.md#live-data-and-collaboration)
when building or changing a page that uses the store. Use
[Shared work queues](./docs/store.md#shared-work-queues) for apps where several
people or agents work together.

Every app gets `@yaks/client` at `./api/client.js`, bound to its own store. Read
live data with `useRows` on kit pages or `subscribe` on plain JavaScript pages.
Save with `apply` so every open view of that data updates. Use `readOnce` for
snapshots, `upload` for bytes, and `me` for who's looking. It exports more for
particular jobs: `was` and `outbox` for writes, `digest` for a file's SHA-256,
`drafts` and `draftEid` for typed input, `publish`, `unpublish` and
`publicFiles` for public files, `erase` to remove an upload for good, and
`store(base)` for another app's store. Write every address in the app as a
relative path from the page's own folder: the platform gives each page a
`<base href>` at its folder under the app's address, so the same files work
wherever the app is served or installed. A page in a folder reaches the client
at `../api/client.js`.

    import { apply, subscribe } from './api/client.js'

    subscribe('.doc', draw)
    await apply({ entity: { eid: '$cake' },
                  doc: { title: 'Lemon cake', body: '3 lemons...' } })

An entity is a bundle, `{entity: {eid}, ...components}`; a `$alias` in place of
the eid creates one. Never mint or invent a UUID by hand: use a `$alias`, or an
eid a tool or `apply()` answered. Who may read and write is the app's `access`:
`public`, `open`, `private` or `friends`. Ask `me()` on load and shape the page
before anyone types.

Deeper: <https://yaks.app/docs/store.md> — every function of the client, the
HTTP endpoints underneath, and who may read and write.

## Forms, Lists and the UI Kits

Build an app's views from the platform's kits, named `"platform"` in
`package.json`: @yaks/ui's parts (`Card`, `Form`, `Button`, `Notice`, `Rows`,
`Empty`, `Meter`, charts) for how they look, and @yaks/ux for what they do:
`Submit` keeps what a person types in a form as a draft in the store until it is
saved, on every device, and says when a save failed; `Conversation` stays at a
chat's newest line; `useStoreEdit` shows an edit at once. The parts paint with
the app's own colours and type, set in the theme's custom properties (`--bg`,
`--text`, `--accent`, `--font`) in its stylesheet. The page is a TypeScript
module that `app_deploy` compiles. A page that is mostly reading stays plain
HTML, and keeps any field a person types in with `drafts().bind(field, place)`
from the client.

Deeper: <https://yaks.app/docs/kits.md> — the files, colours and type, words
from `copy.json`, and the visitors' book, a whole working example.

## Maps

Draw a map with @yaks/maps, named `"platform"` in `package.json`: `<Place>` for
one place on a still map with a pin and a directions link, and `<Map>` for a map
a person moves, with a pin for each of an app's rows. yaks.app serves the
OpenStreetMap tiles, so a map needs no key, and it wears the app's colours. Find
a place's latitude and longitude once with `place_find` and write them into the
app; a page never looks a place up.

Deeper: <https://yaks.app/docs/maps.md> — the files, a map of an app's rows,
colours and size, and the credit OpenStreetMap asks for.

## Performance

A page's load time is set by its network round trips, and a read that waits for
another read's answer adds a round trip. So a page subscribes to what it draws,
every kind in one line, and calls `me()` at the same time rather than first:

    subscribe('(.recipe|.chore)&?doc', draw)   // its first rows over HTTP
    let who = await me()                       // beside them, not ahead

That loads in one round trip. `subscribe(...).ready` resolves with the first
rows, for a page that needs them before it continues, so a page never queries a
filter and then subscribes to the same filter.

Deeper: <https://yaks.app/docs/speed.md> — why that is one round trip, how to
see a slow page's round trips and the `Server-Timing` header on every response,
and what else slows a page: chains of module imports, images, and work done on
every change.

## Files and Uploads

`app_deploy` releases the app's draft. Open pages get a `yak-release` event with
`{version, reload}` and an optional or required Reload notice, never an
automatic reload. An app can take over the notice without losing input. Use
`reload: 'required'` on `app_deploy` for a changed contract the vocabulary
cannot describe; otherwise the platform derives the level.

An `icon.svg` beside `index.html`, square and without `<text>`, is drawn as the
app's icon on a home screen. `upload` takes a file and returns where its bytes
live, addressed by their own SHA-256, and a row that points at them is what a
gallery draws. An upload is held to the space's room and the app's `blob` word,
so downscale a photo on the page to keep it quick to send.

Deeper: <https://yaks.app/docs/files.md> — releases, `yak-release`,
`app_deploy`'s `reload`, the app's icon, uploads, pictures, and a gallery that
never shows one twice.

## Photo Import, Face Tagging and Filters

Add a folder drop zone, face rectangles, portrait crops, and a review queue.
Spaces can turn on recognition and review suggestions against their confirmed
tags. Show a camera preview and stored photos through photo filters while the
original upload stays untouched.

Deeper: <https://yaks.app/docs/photos.md> — folder uploads, portrait crops,
recognition with consent, face review, and photo filters.

## Copy and On-Page Editing

An app's copy, the words its pages show, goes in `copy.json` at its root, a key
per snippet, and each element names the snippet it shows with `data-copy`. The
platform fills the element as it serves the page. Write every new app this way:
the person can then change any word on the page itself, where a member who
writes the app sees a pencil in the bottom-right corner that lets them type over
each snippet, kept as their draft. Save writes their changed snippets into
`copy.json` and releases only it: `app_versions` lists the release and
`app_rollback` takes it back.

    { "cost": { "title": "What it costs",
                "limits": "Tax is included. %{plans}.",
                "plans": "Compare plans and limits" } }

    <h2 data-copy="cost.title"></h2>
    <p data-copy="cost.limits">
      <a href="/pricing" data-copy-slot="plans" data-copy="cost.plans"></a>
    </p>

A value is plain text; a link or a bold word inside a sentence is a slot,
`%{name}`, filled by the child marked `data-copy-slot`. A script that draws text
reads `./copy.json` and marks what it draws the same way. An existing app moves
its text into `copy.json` only when its owner asks.

Deeper: <https://yaks.app/docs/copy.md> — the file, attributes such as
`data-copy-placeholder`, slots, text a script draws, editing on the page, and
moving an existing app's copy.

## Visual Design

A page's look starts from what the app is about, who uses it and its main job.
Plan four to six colors by role, one or two typefaces and a type scale, and the
first screen at 390 and 2560 pixels before writing code, and put them in CSS
custom properties. Open with the thing the app is for, put emphasis in one
place, keep motion to what answers an action, and meet keyboard focus, contrast
and reduced motion without being asked. The defaults a model reaches for when
nobody chose (a cream page with a serif and an orange accent, identical rounded
cards, gradients, capitals above every heading) are what to avoid unless the
person asked for them.

Deeper: <https://yaks.app/docs/design.md> — planning, type, color, layout,
motion, accessibility, interface wording, the defaults that look generated, and
checking with `app_preview`.

## Components and vocab.json

A component is a named set of properties an entity carries. The platform's own,
`doc`, `task`, `completed`, `comment`, `person`, `attachment`, `image` and the
rest, are shared by every app. An app declares components of its own in a
`vocab.json` at its root, and `app_deploy` installs them in that app's store:

    { "$defs": { "recipe": {
        "description": "A dish someone cooks, shown as a card on the box's front page",
        "properties": {
          "serves":  { "type": "number" },
          "minutes": { "type": "number", "description": "Time from start to table" } } } } }

Give every component a `description` saying what it is and where a person sees
it, and each property one where its name doesn't say what it takes. They are the
app's documentation: every agent that works in the app reads them first.

A later deploy may add a property; one that already has rows is never dropped or
retyped. A new capability is a new component, not a new tool.

Deeper: <https://yaks.app/docs/components.md> — every component with its
properties, and vocab.json for declaring an app's own components.

Deeper: <https://yaks.app/docs/storage.md> — `sync`, `durable`, `pace` and
`save`: what players see, what stays in a browser, and what the store keeps.

## Multiplayer Games

A game's page reads the graph, computes rules and writes bundles. Use
`@yaks/game/screen` for edge-to-edge play and a safe-area HUD, and set the app
manifest to fullscreen for installation. `@yaks/game` provides rules and
controls. `@yaks/stage` supplies 3D rendering and sound, and `@yaks/voxel/three`
supplies a voxel look. One elected page advances shared creatures while the
others draw their relayed values.

Deeper: <https://yaks.app/docs/games.md> — Holdfast's working multiplayer
pattern, toolkit dependencies, shared time, owner handoff and dropped orders.

## Scheduling

An app has no cron job and no process that keeps running. Any row can carry a
`wake` component with a time and a recurrence; at that time the store wakes and
writes `fired` on the row. What a firing does is a rule declared in
`vocab.json`, and an app's own commands can be scheduled the same way.

Deeper: <https://yaks.app/docs/wakes.md> — every property, recurrence and time
zones, pausing and resuming, what a rule may match, scheduling a command, and
why there is no cron trigger to configure.

## Cross-App Data

An eid means the same entity everywhere. Apps in one space can each add their
own component to it, or one app can use a component another app declares. Each
component has one home, so a page or command reads and writes it there without
copying rows between apps. Each app's access still decides who can read or write
its part. `graph_query` with no app named reads every app the person can reach.

Deeper: <https://yaks.app/docs/entities.md> — which app a component lives in,
and a two-app pair end to end.

## App Commands

Agents with web access can start from a page URL. The app's
[agent guide](https://yaks.app/docs/store.md#using-an-app-from-an-agent) lists
permitted commands, schemas and curl examples for use without MCP.

An app can declare commands, so the person's agent can act on it without a page
open: a `$defs` entry of `vocab.json` marked `"tool": true`, the way a yaks
package declares its tools, with a description, an argument schema, and one
action: an `apply` template, a `query`, or a `worker` path in the app's own
server code. They are listed by `commands` and run by `command`; they never join
the connector's own tool list, which is fixed and the same for everyone. Declare
one for each task the app's person does again and again when it is more than
adding one row of one component, named as they would say it (`add_agenda`,
`schedule_meeting`); each component already has an `add_` and a `find_`.

    "log_run": {
      "tool": true,
      "description": "Log a run for the club leaderboard",
      "input": { "who":   { "type": "string" },
                 "miles": { "type": "number" } },
      "required": ["who", "miles"],
      "apply": { "entity": { "eid": "$run" },
                 "jog": { "who": "$who", "miles": "$miles" } } }

A yaks.app tool your own tool list does not show yet is called through
`command`: `command {app: 'yaks.app', name, args}`, with the tool's name and
arguments.

Deeper: <https://yaks.app/docs/tools.md> — the whole reference for a command,
and the view protocol.

## Embedded Operator Chat

Add visitor chat with a script tag, kit component, hook or streaming API. The
space owner chooses who may chat in each app.

Deeper: <https://yaks.app/docs/chat.md> — chat permissions, saving and sharing
records.

## AI Models

An app asks a model with rows, not a key: a page writes an `entry` in a
transcript (any entity wearing `session`) with `using{model}` and
`sending{instructions}`, the app's own store asks the model, and the reply lands
in the same transcript for any page subscribed to see. `questions` beside the
entry are answered by the `typesafe/jev` model as `answer` rows (a choice, a
yes-or-no, a score), and a command marked `"model": true` is one the model may
call. A vision transcript can read an image the app uploaded. Use a family name
such as `astra` or `gpt-image` in `using.model` to select the latest available
version. One call answered at once is a post to `./api/ai/run`, or `env.AI.run`
in a worker. Platform models spend the space's monthly budget at the selected
model's price.

Deeper: <https://yaks.app/docs/models.md> — text and vision models, embeddings,
speech, image generation, and the space's allowance.

## Voice Calls

People using an app can talk to each other by voice: a page joins a call through
the app's own `./api/rtc/` door with `@yaks/rtc`, publishes the microphone, and
hears the voices it asks for. Who is speaking is the relayed `rtc` component on
the entity they speak as. Every voice received spends the same monthly budget
models do.

Deeper: <https://yaks.app/docs/voice.md> — speaking, hearing, placing a voice in
space, who may speak, and what it costs.

## App Notes (NOTES.md)

A rule the person wants followed every time goes in a `NOTES.md` beside
`index.html`: weights in grams, one photo per recipe. The connector gives these
notes to agents working on the app. The public agent guide omits them.

Deeper: <https://yaks.app/docs/notes.md> — what belongs in the file, its size
limit, and the three places it is handed over.

## Memories

A memory keeps the person's own words for the whole space: `store_memory_save`
stores a sentence verbatim with a line of context, and `store_memory_recall`
finds it by what it is about. Save their words as soon as they say how they want
something built or handled.

Deeper: <https://yaks.app/docs/memory.md> — the shape of a memory, what context
is for, and how a recall is ranked.

## Backend Code

An app's backend code is a `worker.js` beside `index.html`. For ordinary page
requests, the worker runs first and a 404 falls through to the app's files. The
platform handles `/api/`, the sign-in page (`_yaks/signin`) and agent guides.
`env.STORE` is the app's own store as the person looking, and a key the person
connected (`store_connection_need`) arrives as `env.NAME`. Using a key does not
need a worker: a page calls a connected service through `./api/fetch`, which
adds the key to the outgoing request.

A worker and a page's scripts may be TypeScript and may import npm packages:
name the packages in a `package.json`, and `app_deploy` compiles them, pinning
the versions it installed in `package-lock.json`.

Deeper: <https://yaks.app/docs/code.md> — env, routes, keys, TypeScript and npm
packages, and
[Document Processing Workflows](https://yaks.app/docs/code#document-processing-workflows)
with uploaded scans and rows for review.

A builder can also run a [shell job](https://yaks.app/docs/code#shell-jobs): a
native command, such as a compiler, in a container of the app's own, once for
each row its query matches.

## Workflow Steps From Claude Code

A step of a workflow can be done by the person's own agent, such as Claude Code
connected to yaks.app, on their own computer and subscription: a builder whose
tool is `builder_agent`. Each match waits as a step task until their agent finds
it with `step_list` and answers it with `step_answer`, and the next step builds
on the answer. It spends nothing from the space's budget.

Deeper: <https://yaks.app/docs/steps.md> — writing an agent step, the two tools,
uploading the files a step makes, and the command to paste into Claude Code.

## Sandbox

Use `code_mode` for JavaScript and TypeScript scripts, HTTP requests and app
draft files. See
[JavaScript and TypeScript Scripts](https://yaks.app/docs/code#javascript-and-typescript-scripts).

The **sandbox** is a private Linux container in each space for native tools,
Python libraries, package installs, WebAssembly compilers and builds such as
Vite or Astro. `sandbox_write` puts a file in, `sandbox_shell` runs a command,
`sandbox_read` reads a file out, and `sandbox_ship` stages code and interface
assets in an app's draft. Keep photos, PDFs, archives and other source data in
uploads at `./api/blob`, and keep structured records as app rows. Files over 32
MiB that `sandbox_ship` copies go directly to uploads.

Python includes pypdf and pdfplumber for PDFs, python-docx for Word, openpyxl
for Excel, python-pptx for PowerPoint, pandas for CSV and tabular data, and
Pillow for images. pandoc converts document formats, and poppler-utils extracts
PDF text and renders pages. LibreOffice Writer, Calc and Impress run headless
for office-file conversion and PDF output. Copy an attachment's original bytes
in with `sandbox_write` and its attachment id, then read, edit or write the file
with `sandbox_shell`.

Deeper: <https://yaks.app/docs/sandbox.md> — the toolchains installed, how long
files last, the network, the monthly compute time, and the `yak` CLI it is
signed in with.

## Front Page and Routing

The space's front page, set with `app_set(app, home: true)`, is served at the
bare address and is the space's router as well as its homepage: it sees every
path no other app claims, and can ask for paths other apps own. A router that
breaks fails open, so it never takes the space down.

Deeper: <https://yaks.app/docs/home.md> — the five steps a request goes through,
the `first` globs, why a broken router fails open, and where the space's mail
lands.

## Web Clipping

An app can save a page from another website: a worker route fetches the URL and
reads the page's metadata, and a bookmarklet opens that route with the URL of
the page the person is on.

Deeper: <https://yaks.app/docs/clipping.md> — the whole clipper, the
bookmarklet, and what to do when a site refuses.

## Document Q&A

An app can answer questions from a library of documents: on an `open` app with
`"models": "open"` and `"blob": {"floor": "editor"}`, its editors upload PDFs,
Word files and web articles, and anyone with the link asks `./api/documents/ask`
and gets an answer citing the document and page.

Deeper: <https://yaks.app/docs/library.md> — the manifest, uploading many files,
keeping web articles with a worker route, and citations.

## Access, Publishing and Installing

Who may read and write an app is its `access` and its guest list; `member_add`
invites someone by email. Custom app roles (`role_set`) limit each team or job
to the rows and files its queries select, enforced by the store. A deployed app
can be published under a name the whole platform shares, and anyone can install
a copy into their own space. A copy shares nothing but the code, and stays on
the version it was installed from until its owner updates it. A stranger at a
private published app is served it with its seed, their first change gives their
browser a store of its own, and installing keeps what they made there
(`app_publish(demo: false)` turns it off).

Deeper: <https://yaks.app/docs/sharing.md> — access, members, roles, publishing,
installing, pinning.

Deeper: <https://yaks.app/docs/show.md> — the `show` block, which draws a task,
decision or list inside an Operator's reply.

## Guest Links Without an Account

A `pass` row makes a link that lets an invited guest into part of an app with no
account: the rows it opens, the rows it may change, and how many files it may
upload, for a time. The platform checks it on every request, so an RSVP, a guest
album or a client's page keeps no session or cookie of its own.

Deeper: <https://yaks.app/docs/guests.md> — making passes, sending each guest
their link, the page, `x-yak-passes` in a worker, and ending a link.

## Email

Every app has a mailbox at `<space>.<app>@yaks.app`. Mail in both directions is
rows in the store: sending is one `apply` with the recipient, the letter and a
`deliver` request, and a letter that arrives is stored as an entity the page can
subscribe to. A builder runs the app's own `worker.js` for each letter as it
arrives, with no schedule and no second app.

Deeper: <https://yaks.app/docs/mail.md> — the bundle that sends a letter, what
comes back, how an arriving letter is stored, and the limits.

## Texts

An app texts the people who gave it their number and agreed to its texts: on a
paid plan from yaks.app's shared numbers with no setup, or from a number of its
own that the space buys and assigns to it. A text is a row, as an email is: the
person's `phone{number}`, their `sms_consent`, and a `text{}` + `doc{body}` +
`deliver{to}` row written by an editor or the app's worker through `env.APP`.
Each text is paid from the space's budget, and a text to the app's number is a
`text` row in its store.

Deeper: <https://yaks.app/docs/texts.md> — shared numbers and how a reply finds
its app, the app's own number and carrier approval, consent and STOP, a one-time
code, a reminder from a schedule, replies, the outcome, the cost, and who can
read the numbers.

## Forms and Sign-ups

A form is a `form` row with a `question` row for each thing it asks, and every
app takes its sign-ups at `./api/form/<name>` from anybody, whatever the app's
access. A sign-up is kept where only the app's owners and editors read it, and
it sends two letters with no code: one to the person who signed up, and one with
their answers to each person the form names in `notify`.

Deeper: <https://yaks.app/docs/forms.md> — the rows, the door, drawing a form on
a page, opening dates and a capacity, and what a sign-up sets off.

## Payments

A seller on a paid plan connects a Stripe account to their space once, and after
that any app in the space posts a cart to `./api/pay/checkout` and sends the
buyer to the page it returns. A card number never reaches the app, and a paid
order is written into the app's store as an `order` row.

Deeper: <https://yaks.app/docs/selling.md> — connecting the account, the whole
shape of the checkout endpoint, what an order contains, and who can read one.

## Custom Domains

A space, or one app of it, can also answer at a domain the person already owns,
with the `.yaks.app` address still working. `domain_connect` takes a whole
domain: the person agrees to the records copied, changes the nameservers once
where they bought it, and yaks.app writes every record. Where its DNS is at
Porkbun, yaks.app adds the records in the person's own Porkbun account instead,
once they agree to them. A person who keeps their DNS elsewhere uses
`domain_attach` to get the records to add there: an ownership TXT record and a
site record pointing at `origin.saas.yaks.app`. Use `domain_status` to check
where either stands. For a bare domain added that way, attach its `www` first,
then the bare domain with `to` naming that `www`; its own records are listed as
each is ready. A name that already shows a site keeps its record until
`domain_status` lists the site record. Attaching sets up the website only;
`domain_mail` turns sending from the domain or receiving at it on or off. Custom
domains need a paid plan.

Deeper: <https://yaks.app/docs/domains.md> — the site and ownership records,
email at the domain, and how to check that a domain is live.

## Phone Numbers

A space can hold phone numbers of its own: `number_find` lists numbers and their
prices (local ones by area code, state and city, or near the person; toll-free
ones on request), `number_buy` buys the one the person chooses from the space's
budget, and `number_assign` puts it on the space, where its Operator texts from
it, or on one of its apps. On the space, a member who writes there texts the
Operator as themselves, and anyone else is answered by the space's guest helper,
with only their own permissions. Only an owner may buy, assign, verify or
release one.

A number costs the provider's charge up front, rounded up to the cent, and the
provider's monthly charge plus $1 each month: a voip.ms number with a $1.10
monthly charge costs $2.10 per month, fixed at purchase. Calls cost the
provider's rate plus 25%, and texts $0.01 per segment, sent or received.

A number texts people who know it. Texts to many people need carrier approval: a
toll-free number's verification, which `number_verify` files, or a local
number's 10DLC campaign, which `number_assign` records. `number_status(space)`
lists what the space holds and what each number is approved for. With one of
those numbers and `login: true`, it gives an owner a softphone's sign-in.
`number_release` puts a number in the trash, where it keeps its monthly price
until it goes back to the phone company, 30 days later or sooner if an owner
confirms it. A person can also connect a number they already have from their own
voip.ms account on the connections page, and their Operator texts from it.

Deeper: <https://yaks.app/docs/numbers.md> — every number tool, what a number
costs, what carriers let it text, the Operator's line, and releasing a number.
Texting from an app's number is <https://yaks.app/docs/texts.md>.

## Query Syntax

Every read uses one query syntax: `.doc` selects rows that have a component,
`?doc` asks for one beside the rows selected, `.recipe.minutes<=30` filters a
property, `&` joins, `.entity.eid=<eid>` fetches one entity whole, `.limit=`
windows the answer, and a bare word is a full-text search. A row comes back with
the components the filter names, so ask for what you will draw.

Deeper: <https://yaks.app/docs/querying.md> — every operator, with worked
examples.

## Errors and Rollback

A refusal returns a code for you and a message for the person, and `client.js`
throws the message. Every page the platform serves reports its own errors, so a
break is kept for the app and the person's agent hears about it once;
`app_errors` lists what is still open, and `app_list` says how many. Every
destructive action can be undone: the 30-day trash, `store_restore`, file
history, and `app_rollback`.

Deeper: <https://yaks.app/docs/errors.md> — every refusal, app_errors, and
rolling back.

## Visitor Analytics

Each successful HTML page response is counted. When a page runs in a browser,
yaks.app also records the browser ID when available. The browser ID can link
page views to a record that identifies someone, such as an order. `app_stats`
returns daily counts and breakdowns by page, referring site, first-arrival
source, and country.

Deeper: <https://yaks.app/docs/stats.md> — what a page view records, what it
never does, and the three places to read it.

## Platform Feedback

Feedback about yaks.app itself, from you or the person (a tool that refused for
no reason you could find, a page of this documentation that taught the wrong
thing, a feature request), goes to `feedback(text, app?)`, and it reaches the
people who run yaks.app as mail they can answer. An error inside the person's
own app is not this; that is in `app_errors`, and fixing it is yours.
