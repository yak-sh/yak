---
name: yaks-app
description: >
  Use for yaks.app platform code (its packages and workers/yak), kernel Workers,
  stores, app vocab/rows, platform words, connector tools/prompts/guides, space
  spending, or building and fixing yaks apps. For changes to a hosted app, start
  its space's Operator. Shapes are vocabulary; migrations are
  data-migration; pricing is yaks-app-business.
---

# The yaks.app platform

Design for partial success. Saving a draft can succeed while publishing
waits. Commit each independent obligation with the work it follows
(`effects-and-rules`) so it can resume after an outage. Keep authorization
and required reads explicit. For independent extras, `part` from
`@yaks/effects/progress` reports a failed read through the callback you
supply and lets the rest of the page load. Show what survived, the dependency
and the next action from the saved records (`ui-building`). Test a dependency
going away, reopening the page and resuming without repeating a delivery.

For a task changing a hosted yaks app, use its space's Operator:

```sh
yak operator_chat --space <space> --as <tunnel-owner> --provider machine-only --say @<task-brief>
```

On the shared box, the tunnel is on Jeff's personal space and its saved
account is `jeff`. The default agent account is for checks. The selected account
needs access to the app's space as well as ownership of the tunnel. Name the app
and give the task's words and feedback. Follow the returned task with
`operator_read` in the same space and under the same account. Keep
`--provider machine-only` when sending follow-ups. The tunnel does not serve the
`checks` account, so for a fixture in `checks` use `--space checks --as checks`
with no `--provider`; its Operator answers on the hosted model.

Send a space platform news only when your brief asks for it; each item starts
that space's Operator, which spends the space's budget. To send it, once the
change is live: `yak admin news <space> '<what
yaks.app now does, and what to use for which need>' --app <slug> --as
admin@bot.yak.sh` (@yaks/mail/platform-news). Its Operator is started on
the `platform` channel and keeps what it learns as the app's memory, for
when the person next works on it, and the words ride once on the next write
of the agent the person connected. Write them for a builder who cannot read our tasks.

A new apex door the `yak admin` tools call is listed in
packages/admin/forward.ts, and the root-owned forwarder that runs that file is
not replaced by `land` or a restart: reinstall it as packages/admin/README.md
says, or the tool answers `403 Choose a platform control door`.

The guide (`plugins/yaks-app/public/docs/`) is the one account of what yaks.app can
do: Operators, a person's own assistant and our reviewers learn the platform
from it and nothing else. So a change that alters what yaks.app or a yaks app
can do (a tool, an ability, a limit, a price, something it stops doing)
changes the guide page that covers it in the same commit, including any line
that says it can't. Grep `public/docs` for the feature's words, its tool names
and "not supported" to find those lines, and cite the code behind each line
you write or check (`writing-documentation`, Cite what you checked). When
`land` answers with documents citing code the landing changed, update
them before you finish.

Every person's apps run here: their recipe boxes and trip plans, their sign-ins,
the message they haven't sent yet. Every commit on main reaches all of them
within minutes, and nothing stands in between. A change that is merely wrong on
yak.sh can lock someone out here, lose what they typed or break their app, and
a careless wake is billed by the row across every store at once.

So work here the way you'd work in a building full of other people's things:
gently with what they hold, quick to put back what you moved, aware that every
room you walk into costs something. What we're proud of is quiet: an app that
costs nothing while nobody is in it, a deploy nobody notices, a rename a client
never feels. What makes us wince is a deploy that signs everyone out, a default
that opens a door, a poll that wakes every store on the platform.

Nothing an agent does erases a person's app or space, the demo space and test
accounts included. A delete goes to the trash, dated 30 days on
(`trashed{until}`, @yaks/store/trash-expiry), and the daily sweep erases it
once that date has passed, or the person sooner through the shared confirmation
page. What a sweep trashed has no date and is kept. An app already in the trash
releases its slug; a restore whose old slug was taken gets a free numbered slug
and tells the person. Shared names (space slugs, phone numbers, domains and
hostnames) stay held in the trash. A trash full of old apps is fine to leave
there. A bot account's letters (`yourname@bot.yak.sh` and the other
`@bot.yak.sh` owners) land where an agent can read them, and an erase link in
one is still a person's to press, never an agent's. When a reply or a recording
mentions the trash, the words are what to fix, never the trash.

workers/yak/README.md is the reference for bindings, the Worker's own secrets
and setup; this is the map and the feel.

## Where new work goes

New code goes in a @yaks/* package, never in workers/yak (M-17). workers/yak is
becoming wrangler.toml, `config.ts`, the generated imports and an entry of about
30 lines (D-456). Every other file in it is code on its way out: change one to
fix it or to move it out, never to add to it. The parts below name the
workers/yak files that hold today's code so you can find it, not as the place to
extend.

A whole feature lives in the package that owns its idea, its effects included.
Splitting one into a pure half in a package and its routes, tools, store hooks
or binding calls in workers/yak is how workers/yak keeps growing. Each of those
has a door in the package:

- **A route** is the package's `./worker` facet, `routes(options, env)`, with
  the plugin added to `config.ts` `worker.plugins` (@yaks/workerd's README, "A
  Worker from a config"). A route in `kernel.ts` is old code.
- **A binding or secret** is a plugin option, `{"binding": NAME}` or
  `{"secret": NAME}`, read from the Worker's env when accessed. A package never
  needs workers/yak to reach Cloudflare for it.
- **A store's words, tools, effects and rules** are the package's `./vocab`,
  `./tools`, `./effects` and `./graph`, listed in that kind of store's plugin
  list: `directoryConfig` and `operatorConfig` in `config.ts`, `appConfig` in
  @yaks/platform/config. A `./tools` tool in the directory or app
  config is listed on the connector with no line in `tools.ts`
  (package-tools.ts `storedTools`).
- **Cloudflare's own half** belongs to @yaks/workerd (the Worker, its router),
  @yaks/durable-object (the object class and its alarm loop),
  @yaks/cloudflare-mail, @yaks/workers-ai or @yaks/cloudflare (the account API,
  deploys, analytics).
- **The hosting platform** (the directory, serving a release, platform tools,
  budgets and plans) is @yaks/platform's.
- **The Operator** is a persona and the session a person opened wearing it.
  @yaks/operator holds what is only a space's Operator's; its conversation is @yaks/session's, its schedules
  @yaks/wake's, its channels @yaks/mail's, @yaks/phone's and @yaks/notify's, its
  page's parts @yaks/ux's and each owner's `./ui`.

When what you are extending exists only in workers/yak (a `Store` hook in
graph.ts, a tool in tools.ts, a part of
operator-page.ts), move that part into the package first, or give the package
the door it lacks (M-39503), then build there. T-163653 lists the moves and the
package each area goes to; the move for your area is the one to do or to follow.

## The parts

- **The kernel Worker** (`workers/yak`). `index.ts` is the entry the runtime
  loads, composed by @yaks/workerd from `config.ts` `worker`; a new route is a
  package's `./worker` facet there. `kernel.ts` is the older router. What every request passes first is
  @yaks/serving's: `gateway` (isolation, the one catch, session renewal) and
  `hostnames` (custom domains), lent this Worker's pages and directory by
  `gate.ts` and `kernel.ts` `hosted`. Every route runs inside one catch that
  reports a failure (`unseen.ts` `fault`) and lets a deliberate no pass
  (`unseen.ts` `refusal`). A door with a catch-all of its own answers through
  `defects.ts` `refusing`: a refusal or a relayed answer keeps its status, and a
  failure raised there is reported and thrown on, never answered as a 4xx.
- **The front** (`front/`): yak-front holds the routes and answers what Site's
  cache holds (@yaks/serving/front and `kept-page`), so a request answered from the edge doesn't wait
  for the kernel to start: its upload is 11 KB against the kernel's 3.7 MB, and
  a hit through a service binding runs no code of the Worker behind it. It holds
  no secret and opens no store: everything else, and every failure of its own,
  goes to the kernel unchanged. So a module it imports reaches no graph stack;
  check the upload's size when you add one. A first-time visitor gets their
  instrument at the first door that uses one, not with a kept page.
- **A store**: one Durable Object per app (`graph.ts`, moving to
  @yaks/durable-object's one object class and @yaks/platform's plugins,
  T-163669; a new store behavior is a plugin's facet), a graph composed from
  the packages: `appVocab(manifest)`, @yaks/durable-object's storage over
  @yaks/sqlite, `graph()`, `api()` and sockets. It owns no behavior of its own.
  Every object is hinted to eastern North America (@yaks/platform/hosted-children `STORES_AT`), and
  Cloudflare puts it near the Worker that first reaches it there, so one the
  kernel reaches first stands beside it (ORD, IAD), since the kernel makes every
  call a store answers. Elsewhere in the region costs each call more (EWR about
  12 ms, MIA about 25, T-149707). An object never moves, so a store far from it
  (`/api/relocate?where=<handle>&colo=IAD` says where one stands, reaching a new
  name first from the kernel) moves to a new object through relocate.ts:
  `?store=<handle>&prepare=<new>`, then `&to=<new>`, which hands every request
  on and names the new object in `app.store`. `yak admin relocate [--move]` does
  it for every far app, and answers each store's line.
- **The directory**: the store named `yak/platform` on the platform's own
  vocabulary (`directory.ts`, `meta.ts`, moving to @yaks/platform, T-163668): spaces, apps, members, deploys. Its
  file stands in the object `PLATFORM_OBJECT` (`@yaks/platform/hosted-children`), near Chicago; an
  object can't move, so moving it is a new name there and a copy. Every door
  asks it who may do what before a request reaches an app's store. What its
  writes owe (a release's commit, a trash notice) is an effect a worker runs
  after the write answers, so a test that reads one awaits the platform's
  `settled()` first.
- **Names and handles**: what the platform keeps for a space or an app is named
  by a handle written at birth, `space.store` (`ada.1f7c3e`, the root of its
  keys in the bucket) and `app.store` (`ada/cookbook.385dac`, its Durable Object
  and script), never by its address. A rename is a directory write (directory.ts
  `rename`); the address left behind redirects until another space takes it,
  which anyone may (D-399).
- **The serving copy**: a copy of the directory's answers (`directory-copy.ts`,
  `serving-copy.ts`) that stands in when the directory stalls. The directory's
  own answer stands as read and is copied behind it, off the request's path; a
  copied body answers only while the copy holds its revision current. A
  directory write raises a fence on the copy until it commits, so a copied body
  from before it never answers, and asks for it above the revision it holds
  committed, so a copy that fell behind costs the write nothing. While the
  directory is paused under a fence, the copy answers from before it only when
  the write can withdraw nobody's access: every word it writes declares a
  `fence` class (`"keep"` for a cost, a letter, a title). A word that declares
  none may withdraw access, so its fence ends every earlier answer. A committed
  fence that outlasts `RAISING` is kept as a `serving_fence` row. A directory
  that can't answer for a moment (a throw, a 5xx, no revision) is waited out, at
  most `FENCE_WAIT`, never refused, and a read that gives up says what its last
  look saw. A store takes the kernel's word at the revision it read, and rereads
  the directory only for a request older than one it already acted on. Every
  call on a request's path is a round trip someone waits for: the copy once cost
  more than the directory reads it checked (T-132705), so keep its calls behind
  the answer, and ask it only after a read has gone `STALL` without one. The
  exception is a route read that names nobody, or an upload's (apps.ts
  `routeApp`): a page's every file and a crawler's every address ask the same
  line, so it asks the copy first, which answers only at a revision it holds
  unfenced (T-3848).
- **Asking the directory**: the reads a request starts in one turn travel as one
  trip (directory-copy.ts `gathered`, the store's `/reads`), each answered its
  own line. So a page starts everything it needs at once and awaits it together
  (apps.ts `desk`, `foresee`), and only a read that needs another's answer comes
  after it: a second read waited on in turn is a wait, a second read started
  beside the first costs nothing. A page reads only what it draws: a list its
  page of rows (`.order`, `.limit`, `.after`), a figure a `.count`, and the rows
  those point at by key (admin.ts `gather`). A fact no row stores, such as who
  is a test or when a space was last active, is a computed property the store
  answers in SQL (@yaks/platform/directory-derived), never a reason to read
  every row and work it out. Fourteen reads of the whole directory at once
  filled its 128 MB and reset it (T-4179, T-4182). A page that asks many stores
  (the admin's Sessions and Spending) answers a look ahead (@yaks/ui/navigate
  `lookingAhead`) 204 and reads nothing.
- **Serving an app**: `apps.ts` serves its files and `./api/*`; `door.ts` hands
  the store the caller's standing, including its access mode (`x-yak-access`).
  Every HTML page leaving for a browser is woven the platform's inline scripts
  (`page-script.ts`): the reporter, the release listener, and on the free plan
  the "Made with yaks.app" badge (`public/badge.js`). Each is filled with its
  app's copy first (`page-copy.ts`): an element marked `data-copy` shows its
  snippet from the copy.json of the release it came from, or a preview's draft,
  and an app with none is served as written. A platform page's parts are
  `ui-building`'s. Every file a page loads, a file page's or a worker's page's
  and stylesheet's, is pointed at its release (`/api/assets/<release>/…`,
  `immutable`, apps.ts `released`/`kept`); only the page revalidates, and an
  asset loaded at an address it can be asked again at is reported (`mutable`).
- **yaks.app's own pages**: the home page, its variants, pricing, help and the
  legal pages are the `home` app in the `yak` space (apps/home), drawn from
  `site/*.tsx` by `deno task content` and released with `yak admin push`. Site
  asks that app for each page as a custom domain's root is asked (site.ts
  `HOME`, `aim` with the mount `/`), keeps it tagged with the app so a release
  purges it, and answers the Worker's own copy in `public/` where the app has
  none to give. The variant split, the funnel and the front run before Site and
  are unchanged by it. Everyone is served the same kept page; its
  sign-in check (`/login/who?pencil`, site.ts `pencil`) answers the pencil's
  tag for a person who may write the app. Only the app's own page asks for it,
  so a page answered from the Worker's copy has no pencil. The app's page is
  served where its drawing matches the deploy's, a hash of markup and copy keys
  that leaves out the words (@yaks/site `site().page`), so read no word outside a
  draw. The pencil's doors and every open tab's release check are
  the app's own `api/` at the apex's `/home/api/` (site.ts `HOME_API`, the tags'
  `data-yak-api`), since `/api/` there is the apex's. A release check sets no
  cookie (apps.ts `checking`), so it leaves a stranger a stranger at `/login`.
- **A tab's page graph socket**: held by its person's `PageGraph` object
  (@yaks/operator/page-graph-door `pageGraph`), to which the kernel hands the upgrade once it
  has signed the tab in. Cloudflare sheds a stateless invocation held for
  minutes (outcome `loadShed`: 161 of 217 reach sockets in an hour, T-4523),
  so a socket that lives as long as a tab never ends in the kernel. An object
  holding one is billed for its wall time, so it is one per person and deploy,
  not per tab. The deploy is in its name (`holderOf`) because an object holding
  sockets is busy and keeps old code for up to 30 minutes, which refused lines
  a new page watched (T-6182). An object on older code than the kernel's
  declines the socket and the kernel holds it.
- **The connector**: the tools Claude and ChatGPT call. A new tool is declared
  in the owning package's vocab and run by its `./tools` facet, listed in a
  store's config, or, where it works across a person's spaces, declared as
  `named` in that vocab and named in `config.ts` `connector`; the older tools are in `tools.ts` and the door is `@yaks/connector/connector-door`,
  both moving to each owner's `./tools` and @yaks/mcp (T-163667);
  `plugins/yaks-app/` owns the connector prompts and guide.
- **An app's own MCP server**: `app-mcp.ts` answers `<app>/mcp` for every app,
  the address a business hands its customers' assistants (printbound.net/mcp).
  Its tools are the app's commands the caller may run
  (@yaks/connector/app-command `admits`: a `floor: "person"` command is open to
  anyone signed in, even on a private app), and its OAuth token is granted for
  that one door (oauth-provider.ts `unwrapped`), never the person's account.
- **Spending**: one model and voice budget per space (D-398), spent against
  @yaks/platform's `plans`, `meter` and `standing`, where new spending code
  goes; `models.ts` and `meter.ts` are the Worker's older half (T-163670). A
  spend names its source (a provider, `voice`, `texts`, `browser`;
  @yaks/platform/meter `SOURCES`), which the space's `trend` keeps by the day
  beside what a paying plan covered; /admin/spending (@yaks/spend/ui) reads
  those. Each Operator's store tallies its own requests (@yaks/spend/effects),
  drawn for the admin at `/admin/<space>/_web/spend`. A new thing that
  costs money names its source too. An app's builders are `builders-and-builds`.
- **A person's machine**: a space's tunnel (`tunnel.ts`) reaches its owner's
  machine. @yaks/operator/operator-machine `machineFor` connects a platform
  admin's Operator to their model providers. `@yaks/model/machine` holds model
  routing for both `machine` and `machine-only`.
- **Drawing**: yak-raster (`raster/`), the Worker behind RASTER, draws an app's
  icon.svg as the icon.png a home screen reads (@yaks/model/raster). It is its own
  Worker because resvg is 2.4 MB of WebAssembly, which every isolate of the
  kernel, each waking Store included, would compile on start.
- **Drafts**: a change to a live app, a makeover included, is a draft of that
  app, never a new app beside it; a new app is made, not drafted: its first
  version is released at its own address. A draft (a change to a live app, or
  one of Several directions) is handed as its link, `/<app>/~<code>/`: a random code naming a
  directory `preview_link{code, app, space, person, draft, version, screen}`
  row, opened with no sign-in (a TV, another device). It never expires: it ends
  when its row is deleted, by `app_preview` with `revoke: true` or when its
  draft is discarded (preview.ts `issued`, written.ts `discarded`).
- **Previews**: yak-browser (`browser/`), the Worker behind BROWSER, renders a
  draft for app_preview with puppeteer and checks it with axe-core (@yaks/browser/render
  asks it; `capture` in @yaks/browser/visit renders). Its own Worker
  for the same reason as yak-raster. Only a lab session draws WebGL, on the
  CPU: a preview takes one once its page is refused a context, and `yak admin
  browse` always does.
- **Sandboxes**: yak-sandbox (`sandbox/`) holds the Workbench Durable Object
  (the SDK's Sandbox) and its container, which the kernel's WORKBENCH binding
  names, so the Sandbox SDK is compiled only by isolates that run one. A
  container's HTTPS to the platform comes back to the kernel's
  `SandboxOutbound`, which swaps its placeholder for its grant (`sandbox.ts`
  `swapped`), since only the kernel holds the secret.
- **Keys**: a key a space or app uses is a connection, kept in the directory's
  vault; an app is handed only a sentinel, swapped for the key on the way out
  (@yaks/serving/outbound). That whole corner is `secrets-and-connections`.

## Deploying

A push to main deploys through Cloudflare Workers Builds, which watches the
paths listed in `@yaks/admin/watched`. A build whose kernel bytes match the
serving version's (`inputs:` digest, @yaks/cloudflare `mainStep`) makes no new
version, since a new version starts every isolate cold: it deploys the serving
one under its commit. The build is deterministic, so keep it so: a stamp, sha or
time in the bundle or `public/` would make every push a new version again.
Nothing gates it; main's CI reports asynchronously and files bugs. Nobody waits
for CI or a deploy to finish their work. Safety lives in recovery, and recovery
is quick:

- yak.sh's deploy catch-up asks the hook to build a late main head when Workers
  Builds has no build running. It retries refusals with backoff, then uses
  `bin/build-yak production` from a clean checkout of main. See
  [the deploy catch-up](../../../packages/admin/README.md#the-deploy-catch-up).
- The same catch-up times deploys from the start of the deploy command to
  promotion, as `deployed{began, live}`, and reports `deploy slow:yak` when the
  median of the last ten passes two minutes, and `deploy down:yak` when the home
  page doesn't answer once the head is live. Main's gate never waits on or times
  a deploy, so a slow or failed Cloudflare build can't turn it red
  (bench/deploys.md).
- `admin_revert` with `<sha>` reverts a main commit in a fresh worktree, lands
  it and returns after the push. Workers Builds serves the revert
  asynchronously; no landing waits for a deploy. Since main deploys on every
  push, this is the usual way back.
- `admin_rollback` is for a broken build path. It refuses to cross a data
  migration boundary, so it never lands on code that can't read what a newer
  release moved.
- `deno task verify:yak` checks the public doors and watches three minutes of
  live traffic for a 5xx after a deploy.

Staging (yaks.fyi) deploys after production from the same build, so it is a
sandbox for billing, not a canary.

"Live at 100%" is the Worker. Each Durable Object (a store, the directory) moves
to the new version on its own, seconds later; Cloudflare releases them
eventually consistently. A busy object finishes on the code it has for up to 30
minutes before taking up a deploy (wrangler.toml
`[durable_objects.code_update_strategy]`, deferred, `max_delay = 1800`), so an
Operator is not reset under its reply (T-2212). An object failing every request
counts as busy, so a deploy while production fails its probe goes live with
immediate updates (@yaks/cloudflare `updateMode`). A Store defers 5 seconds
(@yaks/platform object-hosts.ts), for a change to its runtime too. A bug fix
defers like any other change, since an immediate update cuts every live object's
calls in flight. Verify directory adoption through
`store_inspect(space=yak, app=platform)` and its `running.version.id`. A version
already live is hurried by deploying it again with
`--durable-objects-code-update-mode immediate` (workers/yak/README.md). A store
a newer Worker reaches answers it on the code it has and never restarts
itself. When that code refuses the caller, the refusal may be a door or a word
only the new deploy has, so the caller's door sends it again until the new code
answers (running.ts `skewed`). Never restart an object to hurry a deploy
along: the instance after a `ctx.abort()` waited 21 and 32 s to run its first
line twice on 2026-11-07, where Cloudflare's own moves started in under a second
(T-150897). Work an object starts behind an answer waits until its caller has
read the answer through, and a beat more (running.ts `onceRead`, `BEAT`): on a
timer set as the handler returns it runs before the runtime has sent the answer
on. A store still behind its caller answers a refusal as a failure the caller's
door retries, and reports it (running.ts `skewed`). So a call from the new
Worker can reach a store still on the previous code: a new store route or RPC
answers as missing for a while, and a probe right after a deploy can see the old
behavior. A bug's occurrence carries the version it ran (`commit`); one from the
previous version in that window is the lag, not the change. Keep a
Worker-to-store call working against the previous store code. A restart can cut
off an answer already being read, so the store door (door.ts `storeOf`) reads
every answer it may send again whole inside its retry, and a caller never
handles a reset. It can send a call again only when its body is bytes, so a
caller hands it a visitor's body read whole, never the request's stream, and a
store's write answers a resend's idempotency key without applying it twice
(forms.ts `formIn`). A lost connection ("Network connection lost.") is a reset
too (@yaks/durable-object `moved`): a call cut off is sent again, and an
instance whose own storage lost its connection reports nothing it meets, since
its replacement redoes the work (defects.ts `redone`). A reset that still
outlasts the retries files under one bug per wording (defects.ts `defect`),
whichever caller and deploy it names. The tracker's own deploy waits for its
object (@yaks/cloudflare/confirm).

The sandbox names a prebuilt toolchain image in `sandbox/wrangler.toml`, tagged
with `sandbox/base/Dockerfile`'s hash. Provision a changed image before landing
its pin with `deno run -A workers/yak/sandbox/base.ts`; `DOCKER_HOST` can select
a remote builder. Worker deploys build no sandbox image. The sandbox's `yak`
downloads its CLI workspace from Worker assets on first use. The app compiler
(`yak-esbuild`, built from packages/esbuild by workers/yak/esbuild/Dockerfile)
is separate: a push that changes packages/esbuild rolls it out, and one that
changes neither its Worker nor its image skips it (@yaks/cloudflare `images`). A
dry run that must not need Docker passes `--containers-rollout=none`.

## Inside a Durable Object

A store is SQLite inside a Durable Object, and the room is smaller than yak.sh.
A query that works on yak.sh can be refused in a store.

- **SQLite limits** (packages/durable-object/testing.ts `LIMITS`): 100 bound
  values, an expression 100 deep, a compound select of 5 arms. Only
  `transactionSync` makes a transaction.
- **No clock while code runs.** Time advances only across I/O, so a time budget
  reads 0 ms. Work is bounded by rows or batches (@yaks/store/mover). The same holds
  for traces: every SQL span reads 0 ms, so a stretch of synchronous work is
  timed by the I/O on either side of it.
- **A new object rarely shares an isolate with the last new one.** Six app
  stores made 20 s apart each found no earlier new store in its isolate
  (T-143307), so a cache kept in module scope did not serve one new store's
  first request. Prove a cache hits live before counting on it.
- **A sleeping object starts in a new isolate**, nearly always, and that isolate
  compiles the whole upload (8 MB, about 280 ms) before it answers: Cloudflare's
  own part is about 50 ms (T-151187, docs/kernel-startup.md). The legacy module
  registry stays because that compile is not billed CPU, and
  `new_module_registry`'s compile on import is: turning it on tripled the
  Worker's CPU (T-1180). So shrinking the upload is what cuts a wake. Start it
  beside what the request already waits on, with `WARM`
  (@yaks/store/starting `start`), which touches no storage, so a start nobody
  follows up leaves nothing behind: a birth's. A store that stands is sent
  `WAKE` (@yaks/store/starting `wake`), which brings it up as any request does
  (boot, release, owed writes) and answers nothing else, so the call behind it
  finds it booted. A page view wakes its app's store for the scripts that ask it
  next, from the edge too (page-cache.ts `shown`, front.ts through `Uses`), and
  the pages that send a person to a space's chat wake its Builder (build-door.ts
  `woken`). Both go through door.ts `ahead`. A Dashboard wakes its Builder
  before the directory says which space it is, from the colo's note of the space
  the person's last one reached (build-door.ts `foreseen`, `noting`).
- **Only the caller knows an answer has arrived.** The runtime sends an object's
  answer on in turns of its event loop, so work begun as the answer was read, or
  on a timer as the handler returned, held it (T-149700). Work nobody waits for
  runs where no answer is under way: the Builder marks its answers while its
  incarnation owes work (build-door.ts `OWED`), and its door wakes it once it
  has one.
- **No promise is kept where another request can reach it.** Cloudflare drops a
  wake one request gives another once the sleeper's request has ended
  (`handle_cross_request_promise_resolution`), so a promise, queue, lock, dedupe
  map or deferred kept at module scope, or on an object memoized there (a door,
  a client, a vault), hangs or fails every request that joins it: an app use
  receipt failed 2,342 times in a day (bug 4be33893d9), a directory write queue
  stalled every write behind one lost turn (T-3866). Module scope is shared by
  every request and every object in the isolate; a Durable Object's own fields
  are not, since it runs all its requests in one I/O context. Keep a value
  there, never a promise, with @yaks/fp: `sharing` keeps a read's answer and
  shares a read under way only within the request (@yaks/workerd/shared binds it to the
  invocation), `lazy` loads a module or client until one lands, `turns` and
  `locks` queue callers that each look at the queue on their own clock, and
  `waitFor` waits on a value another request sets. A promise made by hand is
  made by `resolvers`: a `new Promise` in code V8 has optimized carries no
  request tag (cloudflare/workerd#8228).
- **An isolate's first wake runs every path cold.** Its boot and first read cost
  a store 130-320 ms of CPU against a warm wake's 5-15 ms (T-148354): each
  function runs for the first time, and each per-isolate derivation (a
  vocabulary's words, its description rows) is made then. A bench in one process
  times warm code, so measure a first wake in a fresh process over a stored copy
  of the object (CPU profile with `deno run --cpu-prof`). Keep what the first
  request runs to what its answer needs: work nobody waits for (re-arming an
  owed alarm, `#start`) runs behind the answer.
- **An object's trace leaves out its CPU.** Its spans and
  `time_to_first_byte_ms` advance only across I/O, so a cold Builder whose
  handler span read 126 ms spent 279 ms of CPU, and its caller's fetch of it
  took 761 (T-148780). Time an object by its caller's fetch span (Workers
  observability, by `$metadata.traceId`) beside the invocation's `cpu_time_ms`.
  Everything run before a handler returns is the caller's to wait for, and so is
  the confirmation of every write made before it. So a read does only what its
  answer needs first: a schema is fitted once (a Store once a Worker version,
  graph.ts `#stood`; the Operator's store once a schema print, operator-store.ts
  `FITTED`), a migration that finished says so once (channel-move.ts
  `CHANNELED`), and the rest starts in a timer once the answer has returned
  (@yaks/operator/operator-incarnation `wake`). An object's clock stands still
  while its code runs and reads a timer's own deadline when it fires, so no time
  read inside an object shows how long its code ran (T-150377).
- **128 MB per isolate**, shared by every object in it (`HELD` in
  packages/embedding/held.ts caps vector copies at 48 MB; the vectors are
  `search-and-embeddings`). The kernel Worker has the same 128 MB, so a body
  that can be large is read as it arrives, never held whole: the drop door reads
  its form and zip as they stream (@yaks/blob/form, @yaks/blob/unzip) and pins each file as it
  comes out (tools.ts `pinning`).
- **Rows read are billed.** Installation keeps planner statistics through
  @yaks/sqlite's `analyzed`: Durable Objects permit optimize but refuse
  analysis_limit, so an analyze reads full indexes. Installation only owes
  tables in a durable receipt in the existing schema metadata, and the alarm
  analyzes them a table at a time (`#analyzing`, @yaks/sqlite `analyze`): a
  table that was empty and holds rows, a populated table or index lacking
  statistics after a schema change, every populated table at tenfold growth in
  stored bytes (not row density). One whole-file analyze in the request that
  found a deploy cost the directory 200,000 rows and 2.7 s (T-65622). Complete
  existing statistics are adopted once. Remember empty tables and use plain
  `count(*)` with comparison in JavaScript: workerd bills zero rows while empty;
  `LIMIT 1` and SQL comparisons still bill a row. Optimize alone repeats
  empty-table analysis, scanning stat1 and stat4 while its outer cursor omits
  that work. Prove reopened installs with the kernel's row counters and check
  per-store analytics after the next deploy; a JS incarnation restart alone need
  not reopen SQLite. Measure costs on a throwaway copy; a person's store is no
  benchmark fixture.
- **A scan is a bug the moment it runs.** Every object's driver counts its
  statements (@yaks/durable-object `bounded`, wired for every class in
  defects-runtime.ts `instrument` and in the tracker's constructor). One
  statement that reads 100,000 rows or more and a hundred times what it returned
  files a `Scan` bug, one for each statement shape, tagged with the shape and
  the object. An object past 50 million rows read or 100,000 written in a minute
  (200 million and 500,000 in an hour) files a `Runaway` bug for that object
  and its costliest statement, with its costliest shapes. Cloudflare has no spend cap and its budget alerts
  arrive a day late, so these are how a cost is seen. No statement's condition
  goes without an index (the owner, verbatim: "no scanning tables. and no
  scanning _all_ tables"): the fix for a `Scan` bug is an index or a different
  read, never a higher threshold.
- **A runaway object stops until its window ends.** Every yaks.app object
  refuses past a window (`instrument`), so a miss costs at most its window's
  rows. A stopped Store answers a read 429 with `retry-after` and
  `{error: 'Stopped', message, retry}`, and keeps a person's write in its log as
  `pending` (graph.ts `#kept`, in the ceiling's `free`), answered 202 with
  `retry-after`; its alarm, armed for the window's end, replays it. Past its
  written rows only, it still reads. Its alarm, `tick`, effects, embedding,
  moves, lexicon and statistics wait for the window's end and mark nothing
  failed: `defect` hears no `Stopped`, a boot that meets one runs again
  (`#failed`), an effect that meets one runs again as the same attempt
  (@yaks/effects `deferral`), and the pool writes how a run ended inside the
  ceiling's `free` (@yaks/effects `PoolOpts.free`), so a run that finished never
  runs again. A Builder answers 429 the same way and its alarm comes back then.
  The directory is spared (`#start`): every door reads it. A relocation runs on
  `freely` drivers: it never stops half way, nor leaves either end stopped. A
  page's outbox and socket wait as long as `retry-after` says (client.js). The
  tracker's objects refuse too: a report that meets a stop goes back on
  `yak-errors` delayed until the window ends, a new message that spends no
  delivery (workers/tracker/README.md). A stop thrown across a stub arrives without its
  class, so a caller asks @yaks/durable-object `stopped`, never
  `instanceof Stopped`.
- **A boot is all or nothing.** It runs in one transaction. A schema that won't
  stand unwinds, and the store answers every request 503 with the reason
  (`graph.ts` `#stalled`), still keeping the writes it is sent (@yaks/api/log),
  until fixed code arrives as a new incarnation. A release whose words throw as
  the store selects it is no boot: the tracker hears it, the release before
  keeps serving, and the next deploy is selected (`#select`). So a shape change
  or a backfill has no place in boot. It goes to the store mover (@yaks/store/mover):
  from the alarm, once the store serves, a few dozen rows a batch with requests
  in between. A batch that fails unwinds and waits for the next incarnation
  while the store keeps serving the shape it holds. `admin_move` with rehearse
  true runs every rule in a transaction the store rolls back and says what it
  found. Moving rows people already have is `data-migration`'s ground.

## Asleep is the normal state

Most apps, most of the time, have nobody in them, and an idle store is where
cost hides in work that feels free in code and is billed by the row: a store
that reads itself every minute with nobody playing (T-65228), a connector call
that wakes every app store in the caller's spaces (T-65378), a wake that asks
the directory about every trashed store on the platform (T-65467), a journal
written beside every app's rows (T-65227).

Good work here keeps a clear sense of who owes what: a deploy installs, an alarm
does what was recorded, a read reads, and a store nobody touches costs nothing.

Use receipts help the idle test-space sweep; they are background bookkeeping,
kept alive with the Store's `waitUntil` or the request's background context.
They never hold up a person's response or make it fail. A missed receipt cannot
cost a person's work because any space with a person in it stays outside this
sweep; report the receipt failure as a defect and serve the request. Reading app
listings, diagnostics or permissions through the platform is observation, not
use of those apps, and adds no activity hop to those reads.

- **An alarm does recorded work.** An app alarm fires its stored wakes, moves
  explicitly owed schema rows and rings the workers whose runs are due
  (`graph.ts`). A store runs no effect itself: it owes each run as a row, and
  the Worker that has its code claims it under a lease (workers/yak/README.md).
  Pending effects no worker takes don't arm it. A missing binding leaves its
  runs owed, and each ring for them is reported.
- **A read only reads.** It installs no descriptions, sweeps no sessions,
  reconciles no calls, re-owes no guest registration and joins no startup pool.
  Migration work is armed by a deploy or a mover command (`yak admin
  move`),
  never by a cold read.
- **A deploy installs.** Deployment POSTs materialize schema, lens descriptions,
  shipped rows, command identities and embedding queue triggers. The platform's
  own two stores have no deploy POST: every commit on main is their release, and
  the first request under a new Worker version arms their alarm for the pass
  (`#deploying`) and is served at an ordinary wake's cost
  (@yaks/durable-object's wake logic). An app store's schema pages are derived
  from its vocabulary when read (@yaks/code/graph), so a deploy writes
  none. `schemaReady` trusts the physical `schema` stamp a completed
  installation leaves, epoch and archetypes included, and a cold
  ordinary request inspects no SQL schema signatures when it matches. The first
  request after a deploy that changed a store's words still inspects its
  standing schema (the catalogue and a pragma a table): rows in proportion to
  its vocabulary, never to what it holds.
- **App stores keep no journal until their first branch** (T-65227). They don't
  load @yaks/journal, and declaring journal names in an app manifest doesn't
  turn it on; their inspector reads schema and entities without history. A store
  holding journal tables from that window retains them even when its current
  vocabulary no longer writes history. Changing a declaration never purges
  stored journal data. A store's first branch (the kernel-only `/branches`
  doors, graph.ts `#branching`) records @yaks/journal as required, and from then
  on it composes config.ts `appVersionsConfig`: versions on, attribution and
  feed off. Its live rows become their first versions a page at a time from its
  alarm (`#seeding`, @yaks/sqlite `paced`), under the mover's share of its
  windows; until the last page it makes no branch and answers 503 with
  `retry-after`. Each branch reads and writes through a graph of its own over a
  driver of its own (@yaks/sqlite `moded`), running no effect. The versions sit
  in the store's file, so the bytes it tells the directory count them.
- **A trashed store sleeps.** Trashing or restoring an app or its space commits
  a `notify_trash` effect in the directory beside the mark
  (@yaks/directory/effects). It
  tells every affected store, retries until acknowledged, and reads the present
  state so an older retry can't undo a restore. A directory restart reconciles
  standing marks through its effect sweep; app wakes never ask the directory
  about trash. The store keeps a `dormant` object-storage mark, deletes its
  alarm and closes its sockets; every runtime entry checks that mark before
  graph boot or SQL, and a dormant fetch answers 404. Restore clears the mark
  and arms the store for owed wakes. Permanent erasure stays reachable while
  dormant.
- **A death wakes only the stores it can change** (@yaks/directory/deaths). A store applies a
  delete to its own rows, so its `notify_deaths` effect tells the space's other
  apps (`/mourn`), retried until each takes it, and each applies its references'
  death rules (@yaks/graph `bereft`). Only a sibling whose release declaration
  (R2) declares a reference that cascades, detaches or releases is told. The
  move sweep's wake (`/move`) tells the graves a store held before, once
  (`mourned`).
- **Discovery leaves stores asleep** (T-65378). An app's accepted vocabulary and
  commands are release metadata in R2 (`declaration.ts`), selected by the
  directory's source and declaration pointers. A deploy writes that snapshot
  before committing either pointer, including the retained words and
  borrowed-home declarations the Store accepted; they sit under the space's
  handle, so a space rename moves none. Trashing an app keeps them; a person's
  confirmed permanent erasure removes them. `initialize`, `tools/list` and the
  schema preparation before a named tool call read no app Store. Every release a
  pointer selects has a snapshot, so a missing one is a defect the tracker hears
  about, never a reason to rebuild one from files.

## An app's words

A store's vocabulary is the platform's core documents plus the app's own
`vocab.json` (`vocab.ts` `appVocab`), and today they share one namespace. A new
manifest can't declare a platform word (`RESERVED`, `unsaid`); a word the app
held before the platform took it stays the app's in its own store (`beneath`),
and only there: across stores it is still the platform's, so a write or read
spanning apps routes it as nobody's (@yaks/reach `spoken`), and a write naming
an app never leaves that app's space (`routed`).

So the platform taking a word reaches into everyone's apps, and a collision
breaks that app's store and every door that reads it. `deno task app-grep`
searches every app's live files and kept versions; it is how you find out
whether a word is free before you take it. Namespacing (D-338) is designed, not
built. Shaping the word is `vocabulary`'s ground.

An app's `"platform"` dependencies (its package.json) add their packages' words
on top (`vocab.ts` `lent`), as their code reaches its pages: the declaration a
deploy hands the store carries `packages` (`stated`), and every package's
`./vocab` is bundled into the Worker (vocab-load.ts) so a store composes them with no
list of its own. A dependency adds the components a store keeps (not page-only
`sync: none` ones, nor its rules, tools or effects), never changes a word the
store already speaks, and lends no `_` machinery word (no journal). Its word
declared in vocab.json too refuses the deploy (`unlent`), and one a package
takes later stays the app's in its store; a release that stops naming a
dependency keeps it while its words hold rows (`grew`).

An app-grep audit distinguishes live files, kept versions and published offers.
The mirror's `.releases` indexes are deployed versions; the directory's
`.published` rows name which pinned release an install serves. Follow those
pointers when saying what published code sends, rather than treating every kept
release as a published offer. What app-grep cannot see sends too: a page already
open runs the code it loaded and nothing reloads it, so rewriting a person's
files leaves their open tab sending the old form, and a store keeps queries of
its own. An old form a door stops reading breaks those first (M-37853). So a
store's query and socket doors note each retired spelling the grammar
translates, with the app that sent it and the hour it last did
(`translated{app, spelling, at}` in the platform store, @yaks/directory/used):
`admin_query` over `yak/platform` with
`.translated` lists who still sends
one. A translation goes only when app-grep finds no sender and that list has
none for a while.

## People's things

The platform is where other people keep what matters to them, and these follow
from that:

- **Access fails closed.** A missing or unknown mode reads as private
  (packages/member/words.ts `mode()`), and the directory reports an app row with
  none. A default that opens something is a leak waiting for a stale row.
- **Finding a screenshot's source.** A screenshot names a person's conversation, and the search for it stays inside that person's own spaces: list the spaces they are a member of (`member` rows with `member.person` set to them), search those, and stop at the first match. Never read another person's conversation or store to find it, even when a wider search would be quicker.
- **An agent is an actor of its own** (M-31958). A connector's token or the
  CLI's grant is held by an agent writing for the person (@yaks/connector/connector-door sets `agent`,
  the client's name), so the apps it makes and the deploys it puts live are
  stamped `by` its `acts_for{person}` row (instrument.ts `agentEid`, session.ts
  `acting`), its session in `via`, never as the person's own act. What it says
  to an Operator (operator_chat, the conversation tools) is the agent's words
  in the person's conversation (build-door.ts `storeDoor`), so recall never
  quotes it as theirs. The Operator's own acts stand as the space, named by
  its Operator on every page and as the author of a release's Git commit
  (stamps.ts `writerName`).
- **A guest writes through a vouched via**, with no person (`session.ts`). The
  same cookie holds the browser before sign-in and the person after it.
  `attribution.ts` follows directory receipts to fill missing authors in each
  app, preserving the original stamps. Analytics never receives this identity.
- **Stored pace is per entity, component and vouched via** (`member/pace.ts`),
  with durable `_pace{writes}` clocks. Signing in keeps its browser clock;
  different entities and instruments don't hold one another up. Writes with no
  via share one clock on that entity's component.
- **What people hold keeps working** (M-37923): sign-ins, links, tokens, tickets
  in an inbox. The owner, verbatim: "signing everyone out is not acceptable if
  it could be avoided. same goes for all other tokens". A change to how they are
  made migrates them.
- **Input is precious** (M-59093). The owner, verbatim: "everything they input
  into a computer is precious and should be preserved". A draft, an unsent
  message or a form gets no short lifetime.
- **A letter to a person comes from their Operator.** Anything yaks.app mails a
  person that they might answer is from the Operator of the space it concerns:
  its name, the space's own address (`<space>@yaks.app`), its first person, and
  what a reply can ask for (@yaks/mail/letters). A letter the Operator
  writes lives in its store (@yaks/operator/operator-mail `letterRows`, and mail-host.ts
  `owe` from the kernel for one yaks.app owes the person, uncounted), so a reply
  from anyone finds it (@yaks/operator/operator-letters). A confirmation link goes through
  the directory, from the same address, so the space's trash or allowance never
  holds it back. Only the sign-in code (from bot.yak.sh, Reply-To `signup@`,
  which reaches the person's own Operator) and the "Not delivered" answer to a
  stranger stay the platform's.
- **The Operator sees everything its person can, never more** (T-3006). The
  owner, verbatim: "the operator should feel closer to omniscient than blind. he
  should be able to see everything possible." Anything a page shows a person (an
  app's files, rows, errors and visits, their Updates, friends, plan, budget,
  domains, connections, selling, what they published and installed, the page
  they're on) the Operator reads through a tool or its turn's context. A new
  page or a new fact on one comes with its way in: a line in a tool that already
  reads that area (app_list, whereabouts_show, `self` reads of its own store),
  never a tool per page. What it can reach is said in tool descriptions; only
  what is current goes in a turn's context.
- **Money spends from one budget per space** (D-398), whatever the source.
  Something new that costs money spends from it rather than growing an allowance
  of its own; embedding calls don't count yet (T-59279).

## The connector

Once a listing is published, clients build on it. A tool's name, arguments,
answer and `outputSchema` keep answering until the next listing (M-37853); a
rename serves the old name as a declaration in the owning package's `listed.vocab.json`, run by its `listed-tools.ts`, listed in
`tools/list` like any tool: a client installed from a directory's snapshot
checks the live list before it calls, and a name missing there fails in the
client ("was not returned by tools/list") without reaching us. A client also
holds every answer to the `outputSchema` its tool is listed with and refuses one
that doesn't fit, after we answered 200. Every tool whose answer is entities is
listed with agent.ts `ROWS`, the generic bundle plus the row words a store and
the composing read put beside components (`kind`, `space`): a new row word is
declared there, or every read answering it fails in the client. @yaks/mcp checks
each answer against its listing as it leaves and reports one that doesn't fit.

Prompts and examples start from the person's own situation, never a scenario
invented for them (M-37856; the owner on one such example, verbatim: "these are
still made-up scenarios"). The guide's list of taken words lives in
`plugins/yaks-app/public/docs/components.md`, and `guide_test.ts` keeps it true.

Guide pages live in `plugins/yaks-app/public/docs/<slug>.md`; their frontmatter
supplies the connector's title, brief and description. The title and
description together become the page's skill description in the plugin, which
the Agent Skills format caps at 1024 characters. A title is the subject's
standard technical name (Frontend Data, Backend Code, Performance), and the page
is explicit, technical reference (`writing-documentation`). Link each offered
page from `plugins/yaks-app/public/docs.md` and add its slug to `PAGES` in
`plugins/yaks-app/guide.ts`. The pre-commit hook redraws the connector skills under
`plugins/yaks-app/` from the page and stages them, and `plugins/yaks-app/content.ts`
is written wherever the Worker is built or tested (`gen.ts`); don't edit those
projections by hand. Examples and claims must be checked against the
implementing packages and working apps, not just against other prose.

## Debugging an app

Use `--space checks --as checks` for platform checks. yak.sh's agent CLI
defaults yaks.app connector calls to that account. Use fixture apps with made-up
data in `checks` and dedicated test accounts for the roles you need
(`end-to-end-checks`). `operator_chat --space checks --as checks` reaches its
Operator. Live reports are investigated through the platform admin's read-only
view. `--as admin` selects the platform's identity for production operations.
Jeff-authenticated connectors write as Jeff. His name belongs on acts he asked
to have recorded as his (M-31958).

A call to the Operator is checked the same way, from a number of our own:
`scripts/test-call.ts` beside this skill dials the platform's number from the
idle Telnyx number the `checks` account is known by (its person's
`phone{number}` in `yak/platform`), says each line you give it at its second,
and writes the call's two-channel recording. The call reaches the `checks`
Operator. Its voice is its own: ask it through `operator_chat` to set the one
for the path you are checking (a Deepgram voice for the platform's speech) and
to put it back. The model that answers is every Operator's, the platform's
choice: read it with `admin_calls`, set the one you are checking
(`gpt-realtime-2.1-mini`, `gpt-live-1.1`, `claude-haiku-5-5`), and put it back
at once, as every call on yaks.app takes it meanwhile. What it said and heard is
in its conversation (`admin_copy` of `checks`, the `voice_call` rows), and
@yaks/speech `hear` reads the recording. A talking model's opening is checked
without a phone by `talk()` against OpenAI with μ-law clips at real time, which
is how T-161675 measured 80 of them.

- `admin_query` reads a store, and
  `admin_apply` patches, adds or deletes its rows
  through the store's own apply (`check: true` rehearses and keeps nothing). Both go
  through `graph_query` and `graph_apply` with `space` and `app`.
- `admin_errors` reads platform bugs through the independent tracker's signed
  door (every unresolved one; `--since` narrows by last seen). It summarizes
  time to fix; `resolved: true` adds full explanations of past fixes. Every
  unexpected caught failure reports to the tracker with its catch location
  (M-37965); a new platform bug mails the owner through workers/tracker's
  delivery. Beside it on the tasks MCP server (and `yak bug …` under the default
  config), `bug_show` reads one bug by the global id admin_errors lists, with
  its kept occurrences (tags, stack, request), and `bug_resolve` marks it with
  its explanation once its fix is live, as the last step of every fix: `broke`,
  `cause`, `since`, `fix`, `recur`, a commit by a short sha as Git reads it; on
  the CLI a long `--broke`, `--cause` or `--recur` reads a file as `@path`. A
  bug that only stopped is not fixed and stays open; `bug_reopen` takes back
  your own resolution when its cause was never fixed. A bug has one owner, the
  session holding its task's claim or the one that finished it: to disagree with
  another agent's resolution, comment on that task. `bug_archive`
  hides one that needs no fix.
- A tool's refusal is never a bug. Every one a hosted tool gives (the
  connector's, the Operator's, code mode's, and the MCP door's own before any
  tool runs) is heard through @yaks/tools `refused` and kept in the platform
  store as `tool_refusal{tool, source, space, session, release, at}` with its
  `refusal{code}` and its cause as `content{body}`, values taken out
  (refusals.ts). The directory's hourly `yak-refusals` wake counts what no
  report has (`counted{report}`) into one `refusal_report{}`, grouped by tool,
  code and cause, which is its own platform letter to Shep (@yaks/mail/platform-letter
  `toPlatform`), sent by the pool and marked `delivered{at}`. The letter is kept
  as the record; the same firing moves the occurrences a delivered one counted
  into recoverable graph trash once they are 30 days old (`forgotten`). Their
  retained snapshots are never automatically purged.
- hello@yaks.app is the public address: what people write to the platform, its
  replies to them, and what a person said that the platform relays (the feedback
  tool). Its owner gets a copy of every letter there. Internal mail never goes
  there: whatever the platform writes for its agents, with no person writing
  (the refusal report, the usage alert, the gallery's code review), goes to
  @yaks/mail/platform-letter `INTERNAL`, hello@bot.yak.sh, the yaks.app project's own
  address. Only yak.sh pulls it (yak.sh's Email Routing catch-all to
  holdco-inbox, no owner copy), and @yaks/mail `mail_task` files each letter on
  the project's board.
- `yak admin tail` follows live events. It streams local Wrangler stdout, not
  the MCP door; its account check runs once before the stream, so following logs
  is not app traffic.
- `yak admin throwaway '<command>' [--name <name>]` runs one shell command as a
  test account, `<name>@bot.yak.sh`, and trashes its spaces when it ends.
  `yak
  auth yaks.app --as <address>` keeps a test account across commands; the
  daily sweep trashes its abandoned spaces after seven idle days.
  `yak admin erase <address> --as
  admin@bot.yak.sh` puts its spaces in the
  trash now. A sweep's trashing has no date and is kept. One somebody asked for
  is erased 30 days on, or sooner through the person's confirmation.
- The space's Operator handles app errors. Tracker intake starts the repair
  (`@yaks/tracker/app-recovery`). Read its work with `operator_read` and
  diagnostics with `app_errors`. Report a platform cause with `platform_bug`.
  A member who encounters a problem sees progress in the app and on its card.
  Use `repairStatus` in app-errors.ts for that person's active repair or
  verified fix. Keep code, traces, counts, IDs and test output with the
  Operator, including on deploy, in chat and in Updates. A step the person
  opens in chat is the exception: it shows what the call did, its files and
  diffs included (`operator-step.ts`). Ask the person for
  action only when needed, in one plain sentence.
- An HTTP handler still awaiting its response after 60 seconds reports to the
  tracker once, with its route and pending named I/O waits
  (`defects-runtime.ts`, `lib/waits.ts`). The request keeps running; a streamed
  response's lifetime after headers is separate. Cloudflare's own record of
  every invocation (outcome, wall and CPU time, the object it ran in) is Workers
  observability, read with the cloudflare-api MCP's `telemetry/query` or
  yak.sh's own token (`secrets-and-connections`); an event's timestamp is when
  the invocation ended. An object's event can outlast its answer by a minute:
  while the object has work under way (its alarm, say), the runtime holds the
  last request's event open until that work ends or another request comes. So
  the directory's `/used` read 44 s and a seats query 21 s while their callers'
  fetch spans took 17 and 629 ms (T-149085, the alarm remaking two releases).
  Before calling an event's wall time a wait, read its caller's fetch span under
  the same `$metadata.traceId`. Calls to a store that wait with 0 ms CPU, ended
  by resets saying "instance is no longer active" or "internal error; reference
  = …", are the runtime stalling that object, not our code. Every app door reads
  its app row from the directory, so a stalled directory hangs the whole
  platform; the tracker's minute probe (packages/tracker/hosted/monitor.ts `PROBES`)
  asks such a door and files a bug.
- Row profiles (packages/durable-object/profile.ts) count SQL statements, not
  invocation events, and their labels follow asynchronous work, timers from a
  socket close included: a repeated `ws close` bucket can be a pending save
  retry (packages/api/save.ts) rather than repeated close callbacks. In a save
  query, an entity waiting on time and one missing its non-time eligibility look
  alike; only the former owns a clock retry.
  The directory logs its own as `yak store rows`, a line as it wakes and then
  one a minute or 20,000 rows: rows by route and, under each, its costliest
  statements. Read those lines in
  Workers Logs to name what the directory reads.
- The examples to look at live in the `yourname` space (M-37804).

## Tests

Worker behavior is checked in Deno against in-memory kernels (`probe.ts`
`kernel`, or `fresh` for one test's own kernel). Shared kernels keep tests apart
through their own data. No workerd, server, process or network test runs here;
payment decisions use controlled responses at the payment interface. `testing`
has the selection and fixture details.

When this skill is wrong or missing something, fix it in the same change.
