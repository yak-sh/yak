# Technical Details

This page explains how yaks.app hosts apps, stores data, runs code, controls
access, and applies limits. For setup and everyday use, see [Help](/help).

## Where it runs

yaks.app runs on Cloudflare. The platform is a set of Cloudflare Workers, and
app code runs in a Cloudflare data centre near the visitor.

Cloudflare supplies capacity as traffic changes, without a dedicated server for
each app. An app with no traffic uses no compute.

## Data storage

Each app has its own SQLite database inside a Cloudflare Durable Object. Apps in
the same space can work with one entity across their separate databases: each
component is read or written in the app that holds it.

The platform checks access to each app when it handles a request. Your signed-in
assistant can access your apps on your behalf.

Photos and files are stored in Cloudflare R2 under an app-specific prefix. Files
are addressed by a hash of their contents, so uploading the same file twice
stores one copy. The database stores file metadata; R2 stores the bytes.

Structured app data uses a graph of entities and components. Apps can declare
their own components. See [the documentation](/docs) for the data model.

## Serving app files

An app consists of `index.html` and related CSS, JavaScript, image, and other
files. There is no required framework or build step.

A page script written in TypeScript, or importing an npm package its
`package.json` names, is compiled at `app_deploy` with esbuild, in a container
of its own, and served at its own address. `package-lock.json` pins the
versions, so the next deploy installs the same ones. A compile has 1 GiB of
memory: an app whose six page scripts bundle three.js, Preact and the platform
toolkit, the largest to 1.5 MB, peaks near 300 MB. A compile that runs out of it
is refused, and `app_deploy` says so.

Use React for a new kit-built app. Declare `react` and `react-dom` as npm
dependencies and `@yaks/ui` and `@yaks/ux` as platform dependencies. The app
compiler shares the React runtime across the page and the kits.
[The @yaks/preact plugin](https://jsr.io/@yaks/preact) supports Preact apps. A
Preact app uses the same kits through `preact/compat`.

Files are served from R2 through Cloudflare's cache. A cached file can be
returned from the edge without reading R2. Every HTML file is a page at the
address a static host gives it: `about.html` at `/about`, `docs/index.html` at
`/docs/`. A page that is not there is the app's `404.html`, answered 404, and
without one a path without a file extension receives `index.html`, which
supports client-side routing and direct loads of nested URLs. A `wrangler.jsonc`
naming `assets.directory` serves one folder of the app, so a build can sit
beside its source.

Each deployment creates a version, and the last twenty are kept. A rollback
moves the live pointer to a kept version without minting a new version.
Rollbacks do not change saved app data.

## Server-side code

Apps can receive webhooks or call APIs without exposing credentials in browser
code. A `worker.js` (or `worker.ts`) file runs as a Cloudflare Worker in a
Workers for Platforms namespace, bundled with its npm packages when it imports
any. App requests reach that worker first; a 404 response falls back to the
app's files.

App code never receives your yaks.app sign-in session. The platform uses a token
valid for sixty seconds and scoped to one app database and one visitor. It
removes the token before app code receives the request. An app's keys are kept
in the platform's vault and never reach app code: the worker holds a sentinel,
and its fetches leave through yaks.app, which puts the key in the sentinel's
place for the hosts the connection names.

## Connectors and MCP

The MCP endpoint is `https://yaks.app/mcp` and uses Streamable HTTP. It supports
Claude connectors, ChatGPT custom connectors, Claude Code, and other MCP
clients. No yaks.app-specific client package is required.

Every MCP request requires sign-in, including initialization and tool discovery.
An unsigned request receives a 401 with a `WWW-Authenticate` challenge pointing
to the OAuth resource metadata. `https://yaks.app/mcp?auth=required` has the
same behavior. For clients that support mixed authentication,
`https://yaks.app/mcp?auth=mixed` also serves the signed-out tools: the guide,
gallery and public app reads. Protected calls still require sign-in. An existing
bearer token works at every one of these URLs. Claude's connector directory
lists `https://yaks.app/mcp/claude`. It offers a shorter list: the tools for
making, sharing and running apps, their data, files, mail, connections, members,
tasks and memories, and for asking the Operator and stopping its work. Calls
through it start no image, video or audio model. Both this endpoint and
`https://yaks.app/mcp/chatgpt`, for OpenAI's plugin directory, omit `commands`,
`command`, `code_mode`, `sandbox_shell` and `sandbox_exec`, and list no app's
[views](https://yaks.app/docs/tools.md) as resources. The ChatGPT directory
endpoint also omits browser tools, face recognition, tools that take a key or
hand out a token, tools that sell or buy, and price arguments for publishing. It
reports usage and current limits without subscription offers or Billing links,
and does not give purchase links for paid app copies. The custom connector at
`/mcp` retains its full tool list.

Authentication uses OAuth with dynamic client registration and Client ID
Metadata Documents (CIMD). Accounts have no password; yaks.app emails or texts a
six-digit code and stores the browser session in a signed cookie. Only a keyed
digest of the code is stored.

App pages do not use MCP. They import a client from their own URL and access the
app database through `query`, `apply`, `search`, `subscribe` over a WebSocket
for live updates, and `upload` for files.

## Access levels

Each app has one of four access levels, which can be changed:

- **Public.** Anyone with the link can read it. Only you and invited members can
  make changes. This is the default.
- **Open.** Anyone with the link can read and write without signing in. This
  suits votes, signup sheets, and guestbooks.
- **Private.** Only you and invited members can open it. Other visitors are not
  told that it exists.
- **Friends.** Like Private, and your confirmed yaks.app friends can also read
  it.

An invitation goes to an email address, or to a confirmed friend. It covers the
whole space, or one app when the invitation names that app. Invited people are
owners, editors, or viewers. Only members can change app files; the Open level
applies to app data, not code.

## Custom domains

A space, or one app in it, can use a domain you own in addition to
`yourname.yaks.app`. On the space, the domain serves it the way that address
does: your front page at `/` and each app at `/appname/`. On an app, that app
answers at the root of the domain. You connect it by changing its nameservers at
the company you bought it from. yaks.app then writes the records and serves it
over HTTPS, and your email keeps working. Sending email from the domain and
receiving it on yaks.app are separate choices, both off until you turn them on.

Or keep your own DNS and set the records listed on the **Domains** page. Where
your DNS provider can add them itself, that page has a button that takes you
there to approve them. If the name already shows a site, leave its record alone
until that page lists the new one. Your assistant can report whether each record
is found and whether the domain is live. A bare domain such as `ourbookclub.com`
works this way at any DNS provider.

## Limits

A plan belongs to a space, and each space is free or on a paid plan; it is
upgraded, changed or cancelled from that space, and its members pay nothing. The
free plan allows five apps, three connections, 1 GB of app data, 1 GB of photos
and files, and 100 emails per month. A person owns one free space, and every
other space they make is on a paid plan; a space somebody invited you into does
not count toward yours, and spaces that were free before stay free. Each space
has its own monthly AI budget. The Free plan includes limited AI use per month,
and the allowance can change. The Plus plan includes $8 of AI use per month,
unlimited apps, 10 GB of app data, 50 GB of photos and files, and 2,500 emails
per month. The Pro plan includes $35 of AI use per month, unlimited apps, 50 GB
of app data, 250 GB of photos and files, and 10,000 emails per month. Visitors
are never capped on any plan: an app is served to however many people come.
Operations that exceed a limit are refused, but existing apps and data are not
deleted. Your assistant receives a notice when usage reaches 80% of a limit, and
the space's Operator is told when it reaches one, so it can tell the owners.

The hourly meter estimates each space's request units (an ordinary request uses
one unit; incoming WebSocket messages use one unit per 20 messages, as
Cloudflare bills them). No plan limits them; your assistant can read the count
with `app_list`.

A space on the Plus plan or the Pro plan can hold more photos and files than its
plan includes. Its owner chooses how many GB more in the space's settings
(`space_set` with `files_extra`), which shows the price and the most it can cost
per month before anything is charged. What the space holds past its plan's
allowance is charged by the hour from the space's budget, at the price per GB
per month the pricing page lists. Nothing past the number of GB chosen is ever
stored or charged. While the month's budget is spent, uploads that would add
more past the allowance are refused, and every file already stored is kept.

Past its monthly budget, a space on the Plus plan or the Pro plan can keep going
by use: AI use and photos and files past the allowance alike, billed on the
plan's next invoice at 25% over what the same use costs from the budget. Its
owner sets a hard monthly cap on it in the space's plan settings, $0 until they
choose one, and nothing is ever billed past it. The settings show what the month
has cost so far and what it will likely come to, and the owner is told at four
fifths of the cap and again at the cap. At the cap, models, voices and texts
stop and photos and files stop growing until the 1st, and nothing is deleted. A
plan whose payment is late spends nothing past its budget until it is paid.

Buying a yearly plan at checkout charges the yearly price immediately. The 12
paid months start after any remaining free plan time. A free month earned after
subscribing moves the next charge one month later.

Every page an app serves at a yaks.app address wears a small "Made with
yaks.app" badge in a corner. On a published app it opens the app's own page on
yaks.app, where a visitor can open the app and make their own copy; on any other
app it opens yaks.app. The platform adds it as the page is served, so the app's
files never change, and it keeps clear of the app's buttons and fields. A
visitor who follows it and signs up, then or later, counts as the space's
invite: once they build their first app, the space gets one more free month of
the Plus plan. On a paid plan, `space_set(badge: false)` turns the badge off.

A member who may change an app's files (an owner or editor of its space) also
sees a small pencil in the bottom-right corner of its pages, above the badge
where both show, for editing the words of every element marked `data-copy` where
they stand and saving them as a release of the app's `copy.json`
(<https://yaks.app/docs/copy.md>). Visitors and guests are sent none of it.

The email limit counts incoming and outgoing messages, and only sending stops
when the limit is reached. Incoming messages are still delivered. The count
resets on the first day of each month.

Your Operator and your apps share the space's monthly AI budget for models,
generated media, voice and texts. The Operator's model calls count as they
happen, including conversations that never deploy an app. A connected assistant
such as Claude or ChatGPT uses its own subscription to build and change apps.

Building credit is spent before the monthly AI budget and never expires. The
first space gets a one-time $20 bonus at sign-up. A first paid subscription to
the Plus plan adds $100 to the space it pays for. The first time a space takes
the Pro plan, it gets $200.

Each person has a sandbox in each space: a private Linux container where the
Operator or your agent runs commands and keeps files while it works, to run a
script over a file you sent, call an API, or compile Rust to WebAssembly and
copy the result into your app. The container comes with Rust 1.98.1 (and
wasm-bindgen 0.2.128, wasm-opt 132), Python 3.13.15 with pip, Go 1.27.1, Zig
0.16.0 — which is also its C and C++ compiler — and Deno 2.9.8 alongside Node
and Bun. Playwright 1.65.1 and headless Chromium are also installed. Anything
else installs for that session with `apt` or a package manager; the container's
network reaches the whole internet. One build gets **10 minutes** of container
time; past that the build says so and keeps whatever it has already shipped. A
month holds **1 hour** of compute time on Free, **10 hours** on the Plus plan
and **50 hours** on the Pro plan, the container's and the compiling at
`app_deploy` together, and a space has one container awake at a time on Free,
two on the Plus plan and three on the Pro plan. The container goes to sleep
after one minute of inactivity once its processes have finished. The platform
snapshots changed files and restores them on its next wake.

[The pricing page](/pricing) has every plan in full.

These limits apply to every plan:

- **20 versions** of an app are kept to roll back to.
- An app's own `worker.js` gets **50 ms of CPU** and **50 outgoing requests**
  per request, and **5 seconds of CPU** for one step of a declared command.
  Waiting for an external API does not count toward CPU time.
- A sign-in code lasts **ten minutes**, allows **five guesses**, and yaks.app
  sends at most **three per hour** to one address.
- Without signing in, one place (one IP address) may ask for **5 sign-in
  codes**, register **10 connector clients**, make **60 connector tool calls**
  and send **1 piece of feedback** per minute, and make **300 requests per
  minute** for an app's data. Past that the answer is HTTP 429 with
  `Retry-After: 60`. Signed-in people are not counted, and neither are an app's
  pages, files and uploaded images.

## Current limitations

- **App email uses yaks.app addresses until you turn on email for a domain.** An
  app sends and receives at `<space>.<app>@yaks.app`, and the space's front page
  at `<space>@yaks.app`. Connecting a custom domain sets up its website only.
  Sending from the domain and receiving at it are each turned on by asking the
  Operator, which an owner approves.
- **Images are resized to set widths only.** An upload's address with `?width=`
  answers a smaller WebP copy at 240, 360, 480, 640, 960, 1280, 1600 or 2048
  pixels, optionally cropped
  (<https://yaks.app/docs/files.md#image-sizes-width>); the stored original is
  never changed, and there are no other edits such as rotating or filters.
- **Search does not stem.** A typed word matches the start of a word, so _lemon_
  finds _lemons_, but _lemons_ won't find _lemon_ and _ran_ won't find _run_.
  Quotes require whole words in order. For example, `"lemon"` excludes _lemons_.
- **Live subscriptions share a WebSocket.** The socket attachment can hold about
  2 KB. Subscription declarations that do not fit in the attachment are kept in
  the app store.
- **Deleting a space requires email confirmation.** Your assistant cannot
  complete the deletion. yaks.app emails a confirmation link that is valid for
  one hour because deletion cannot be undone.
- **No wildcard domains.** One custom hostname serves one place — a space or an
  app.

## Exporting data

Ask your assistant to export an app: _give me everything in the recipe box as a
file._ It can read the app's data and files and return them directly. No
separate export request is required.

For a copy of what we hold about you, or to close your account, write to
<hello@yaks.app>. The [privacy page](/privacy) says what we keep and for how
long.

## More technical documentation

[The documentation](/docs) covers the data model, queries, files, sharing,
server-side code, and error handling. Add `.md` to any page's address for the
markdown an assistant reads.

Report an error on this page to <hello@yaks.app>.

## Connected agent conversations

Ask your Operator to tell an agent something, and `agent_tell` keeps the words
as a private row and passes them on. Each of that agent's conversations that
called in the last day gets them with its next call; with none, the next one to
call does. Words about an app are also kept as your memory about that app.

The Operator keeps a private transcript of the words passed to and from a
connected agent. Each outside conversation has its own transcript, even if
several conversations use the same agent. The transcript includes platform news
and queued messages appended to tool results, not the agent's private chat or
ordinary tool output. Recording those words doesn't start an Operator turn.
