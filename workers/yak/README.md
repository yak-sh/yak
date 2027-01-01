# The kernel Worker

What it is and what every binding is for: `wrangler.toml`. The doors:
`index.ts`.

New code goes in a @yaks/* package, never here (M-17). This Worker is becoming
wrangler.toml, `config.ts`, the generated imports and an entry (D-456); every
other file here is code moving into the package that owns it (T-163653). A new
route is a package's `./worker` facet in `config.ts` `worker`; a new tool,
effect or store behavior is a package's `./tools`, `./effects` or `./graph` in a
store's plugin list; a binding or secret reaches a package as an option
(`{"binding": NAME}`, `{"secret": NAME}`). When the code you need to extend is
still only here, move it out first. What this README describes by file is where
today's code is, not where to add more.

Deploy is one command, from the repo root:

```sh
deno task deploy:yak   # dev:yak for a local wrangler dev
```

`deno task dev:yak` and `deno task dev:yak-staging` set `LOCAL_DEV=1`, which
allows `x-yak-host` to select a hostname on loopback requests. A direct
`wrangler dev` needs `--var LOCAL_DEV:1` to enable the same local override.
Deployed requests ignore the header. Production and staging disable both
workers.dev routes and preview URLs; callers use the zone or service bindings. A
local dev run gives the port to `yak-front`, with the query Worker and kernel
behind its service bindings (@yaks/cloudflare/deploy). The apex's `/_cli/`
answers from front's assets there too.

yaks.app's routes belong to `yak-front` (`front/`). It answers what Site's cache
holds, sends app query reads on space hostnames to `yak-query` (`query/`), and
sends other requests to the kernel. Query and kernel use the same app routing,
session and access checks and Store namespace. Each environment's query Worker
requires the kernel's existing `SESSION_SECRET` so cookies and page tokens work
across both Workers. Front falls through to the kernel when the query Worker
cannot take a request.

A deploy of the kernel deploys its sibling Workers from the same commit and to
the same environment: `yak-front`, `yak-out` (`outbound/`, the dispatch
namespace's outbound Worker), `yak-esbuild` (`esbuild/`, the compiler
`app_deploy` asks for an app's TypeScript and npm imports, @yaks/esbuild),
`yak-raster` (`raster/`, which draws an app's `icon.svg` as its `icon.png` with
resvg's WebAssembly, kept out of the kernel so no Store's isolate compiles it)
`yak-browser` (`browser/`, which renders a draft for `app_preview` with
puppeteer and checks it with axe-core, kept out of the kernel for the same
reason) and `yak-sandbox` (`sandbox/`, the Workbench Durable Object and its
container behind the kernel's `WORKBENCH` binding, kept out for the same reason;
a container's calls to the platform come back to the kernel's `SandboxOutbound`,
which holds the secret its placeholder is swapped with). `yak-esbuild` is a
Worker in front of a container running native esbuild; its image is
`esbuild/Dockerfile` over `packages/esbuild`, and its deploy builds and pushes
the image when its inputs change. Sibling preparation runs concurrently with the
kernel bundle. Dependencies must finish successfully before the kernel upload
begins; a failure waits for the other work and refuses the kernel upload.
`yak-site` (`public-serving/`) deploys before the kernel, beside the other
dependencies and the Store and Builder hosts. It serves eligible anonymous app
pages, documentation, and immutable release files. The kernel keeps access
checks for its file requests. Its Purger sends directory invalidations to both
Site caches under its `PURGE_SHARE` of the account's purge quota, which
production and staging split.

For anonymous app pages and addressed release files, the front gives Site 60 ms
before starting the kernel read, and every other app file 250 ms, whether a
browser or a crawler asks. The first response goes to the visitor, and Site can
finish a cache fill behind a kernel response. No other Site hop holds a request
longer than 2 s before the kernel answers it.

`yak-letters` (`letters/`) sends the directory's letters, sign-in codes among
them, and its texts (@yaks/directory/letters). The directory's Store rings it
through the kernel's `LETTERS` binding; it claims each `mail_post` and
`text_post` through the Store's door and hands it to the kernel's `Mail` or
`Texts` entrypoint, so it holds no key. It does the same for each app's Store
(@yaks/platform/app-letters): its `mail_post`, `mail_copy`, `text_post`,
`notice_post`, `chat_post` and `form_post`. An app's ring says its app, space
and addresses, and the kernel's `AppLetters` entrypoint sends from them and
counts each letter to that space. A space's Operator can leave it its
`mail_post` and `chat_post` (@yaks/platform/space-letters), sent through
`SpaceLetters`.

A Store runs no effect itself: it owes each run as a row and rings the Worker
that has its code. A deploy missing one of these bindings loses no work. Its
runs wait as rows, each ring for them is reported
(`no Worker is bound for the
worker …`), and they are taken once the binding is
back.

Four more Workers do what the directory owes and nobody waits on. Its Store
rings each as a service, and each claims its runs through the Store's door and
works in rooms, Durable Objects of its own
([Workers beside an object](../../packages/durable-object/README.md#workers-beside-an-object)),
so as many work as there are runs for. None holds a key: a private entrypoint of
the kernel does what needs one.

- `yak-git` (`git/`, bound as `GIT_RINGS`) does the Git work
  (@yaks/git/effects): release commits, clone packs, pruning and importing
  history, and removing what erasures leave.
- `yak-build` (`build/`, bound as `BUILD`) keeps the toolkit compiled, puts each
  release's wrapper on app workers and remakes releases (@yaks/release/effects),
  through the kernel's `AppDispatch`, `ObjectAssets` and `Remakes`.
- `yak-upkeep` (`upkeep/`, bound as `UPKEEP`) does what the schedules owe: the
  meter, trials and numbers (@yaks/billing/effects), the trash, the kill sweep
  and the hourly check for app stores and Operators that lost their alarm
  (@yaks/directory/store-alarm), and what a directory write owes the edge and
  its seats (@yaks/directory/effects), through the kernel's `Upkeep`. It also
  relays (@yaks/directory/relay) trash notices, samples, icons, splashes, member
  letters, outreach trials and the refusal report. For each app's Store it does
  what that owes outside itself (@yaks/platform/app-upkeep): a form, a guest's
  writes or a withdrawn upload told to the directory, a death told to the
  space's other apps, and a lapsed call closed at Realtime. The kernel runs for
  it, over that Store's door (`app-relay.ts`), its refunds, its decisions asked
  in Updates, its recordings heard, its uploads read and its whole lexicon told
  to the `Lexicon` (@yaks/directory/lexicon). The directory's own owed texts are
  embedded the same way (`embedding-work.ts`).
- `yak-account` (`account/`, bound as `ACCOUNT`) registers, renews and looks
  after domains (@yaks/directory/domains-effects) and keeps connections
  (@yaks/directory/connections-effects), through the kernel's `Account`. It also
  relays what signing up, paying by invoice, referrals, support and chat owe.

`yak-steps` (`steps/`, rung through `STEPS`) runs the builders, stored steps,
model turns, face work, recorded calls, operations (`fetch`, `shell` and the
rest) and owed embeddings of each app's Store (@yaks/platform/app-steps), all of
them relayed.

`yak-model` (`model/`) runs the conversation steps, tools and other work of each
space's Operator (packages/operator/space-steps.ts), relayed through the
kernel's `SpaceSteps` (`space-relay.ts`): each run gets the Operator's store
over its object's door (@yaks/operator/operator-remote). It is rung through
`SPACE_STEPS`. An Operator leaves it only the effects nobody waits on (`quiet`),
such as the day's spend tally, and keeps its conversations' steps, except in the
spaces `OPERATOR_STEPS_SPACES` names, which leave it those too.

A relayed effect is claimed by its Worker and run by the kernel
(`directory-relay.ts`, and `app-relay.ts` for an app's Store), whose writes land
as they are made, under the run's claim.

A schedule is a `wake` row, and firing it is a write that owes its runs. A
Worker must be live before a binding names it, since the Store deploys first. An
effect new to a Worker waits, owed, until that Worker's own deploy.

`yak-query`, `yak-letters`, `yak-git`, `yak-build`, `yak-upkeep`, `yak-account`,
`yak-steps` and `yak-model` deploy after the kernel and `yak-front` deploys
last. The pinned Wrangler bundles once, including node compatibility code and
source maps; the upload reads those generated modules without bundling again.

The front can route a canary host to `yak-site` through `PUBLIC_SITE_HOST`. To
route traffic back to the kernel, remove `PUBLIC_SITE` from the front and
`PUBLIC_FILES` from the kernel. The kernel's `SITE` and `FILES` bindings serve
those requests as before.

Hosted model execution has its own [executor release](../model/README.md), a
Worker and Workflow frozen once published. A production kernel build publishes
the release `workers/model/wrangler.toml` names when it serves nothing yet, and
adds its `MODEL` service binding only once that release has one fully serving
version. If publishing or deployment inspection fails, hosted calls run inline.
Staging and local probes run inline. `MODEL_RECEIPTS` reads the executor's
private request and receipt bucket. A frozen request names each model-facing
image by its source rather than holding its bytes, and the executor reads it
through the kernel's `ModelHost.read` as it runs. Kernel builds never replace a
published executor release.

`MAPS` is the `yak-maps` bucket every app's maps draw from (@yaks/maps,
maps.ts): the Protomaps planet archive and its label fonts, served read only at
`/maps/` on the apex and kept in the zone's cache. Staging binds the same
bucket. `deno run -A packages/maps/refresh.ts` copies the newest build in with
the box's `MAPS_R2_*` secrets, a token for that bucket alone.

An app's store is lent the model providers config.ts `serving` names
(@yaks/serving/app-providers), each a plugin's `./provider` facet asked by the
name it serves under, the first for a model no row names a provider for; no
layer imports one. A provider named bare (`'@yaks/openrouter'`) is the app's
own, called on the app's connection through its egress; one given options of the
Worker's is the platform's, which pays. A call the executor runs carries each of
the platform's credentials (`{"secret": NAME}`) as a sentinel, which the
kernel's `grants` exchange only on the way to the hosts the provider says it
calls. The executor runs only the providers its own config composes; any other
runs in the store. `./api/ai/run`, documents and embeddings reach the own door
of the first `serving` provider that has one (@yaks/model `Native`, Workers AI's
binding), each call held to the space's budget (metered.ts `metered`).

A transcript turn's payer is chosen as it is asked (meter.ts `Keys`). Where the
app holds a connection through the integration config.ts `ownKeys` names for the
provider, a member's turn goes on that key through the app's egress: its
reservation is marked `own`, which keeps the receipt and neither checks nor
spends the space's budget. Every other turn is on the platform's key and budget,
and on the free plan asks only the cheaper models (@yaks/platform/plans
`FREE_OUTPUT`). Each turn refused for that is a `tool_refusal{tool: 'model'}`
row in the platform store.

The kernel deploys once; `yak-sandbox` names a stable sandbox toolchain image by
registry reference. The live Worker's assets carry the CLI workspace, compressed
and addressed by its source hash. A sandbox's `yak` fetches the live launcher
and workspace descriptor; a changed workspace is verified and installed
atomically before running the existing CLI. Each command uses its own immutable
source directory. Commands share Deno's module cache across CLI releases. The
CLI retains its lockfile and uses npm lazy caching, so a cold command downloads
only the dependencies it imports. The first `yak` call pays for the workspace
download and cold dependencies; later calls fetch only the launcher and
descriptor until the sources change. Measured first-call and deploy timings are
retained in
[bench/deploys.md](../../bench/deploys.md#sandbox-cli-delivery-t-65018).

The toolchain image is provisioned separately when its Dockerfile changes:

```sh
deno run -A workers/yak/sandbox/base.ts
```

Pin the resulting `base-<hash>` registry reference in both container configs
before landing. Worker deploys resolve that reference without Docker. The CLI
uses the connector's live `tools/list` schemas, so ordinary platform tool
changes need no CLI image rollout. Production finishes before staging begins;
both versions carry the same commit.

Never `wrangler deploy` by hand. Both tasks go through `wrangler.ts`, which says
what goes live with the kernel; @yaks/cloudflare/deploy runs it. The door runs
`pnpm install` when `node_modules` is behind `pnpm-lock.yaml` — wrangler bundles
the Worker's npm dependencies as files out of that directory, and it is
gitignored, so a fresh worktree has none and a bare `wrangler deploy` dies at
the first of them.

Correct a deployed regression with `yak admin revert <sha>`: main is always
deployed. `yak admin rollback [version]` is for a broken build path and refuses
to cross a data migration boundary. It puts the Store and Builder hosts and Site
back with the kernel. A Durable Object already migrated keeps its data, even
when older code is deployed.

Cloudflare refuses randomness, timers and I/O while a module loads. It refuses
the upload when a module the entry imports does this, but a module opened by
`import()` uploads, then fails every request that opens it. So the split bundles
(`bundle.ts` `regroup`) draw random bytes in the request before each `import()`
and lend them to the module as it loads (@yaks/workerd/lent). A timer or a fetch
at load still fails.

### Store and Builder releases

`yak-store` and `yak-builder` own the production Store and Builder namespaces.
The staging hosts have the `-staging` suffix. The Store host defers updates for
5 seconds, so the calls in flight finish without every live Store restarting at
once; a longer deferral left calls sent on the new version queued unanswered for
one to two minutes on a store active at the deploy (packages/platform
object-hosts.ts). A call the older code refuses meanwhile is sent again until
the new code answers. It updates immediately only for a failing recipe box API
(@yaks/cloudflare steps.ts `updateMode`). The Builder host defers updates until
an object hibernates, with up to 30 minutes for active Operator turns, and takes
only a failing recipe box API immediately. A restarted Builder resumes
checkpointed work. The kernel's own objects, which run a connector's code_mode
(Outlast) and a REPL's cells (Repl), do the same. A bug fix defers like any
other change. To hurry one because the live objects are broken and the probe
doesn't see it, deploy the live version again:
`wrangler versions deploy
<version>@100% -c <config> --durable-objects-code-update-mode immediate`.

A Builder keeps the code it started with until it updates, up to 30 minutes for
a busy one, so for that long the kernel and a Builder can run different code. A
change to what a Builder answers goes in steps: the answer gains the field in
one deploy, and a reader reads that field in a later deploy, once the Builders
have updated. A reader that finds its field missing reads what the older code
answers, and throws a fault only when that is missing too. Accept the expected
version difference, but report other invalid answers rather than treating them
as missing data. A field is removed only once no deploy you would roll back to
reads it: a rolled-back kernel reads a Builder still running the newer code.

A cut text's link reads the sent row from the space's store through the normal
graph read (`wholeDoor` in @yaks/operator/operator-whole).

A tool call is the exception. When a Builder refuses a tool, or an argument,
that the kernel's own declarations take, its code is older (`outdated`, in
@yaks/operator/operator-outdated). Nothing ran, so `storeCall` sends the call
again for up to 23 seconds, then answers `unavailable` and says to try again.

Workers Builds resolves each namespace's owner from the kernel's binding ID.
Each host bundles beside the kernel and uploads only when its bundle or
configuration changes; the two upload together, before the kernel. The kernel,
Site, query Worker, and front use the same owners on their next upload. Check an
affected Store's `running.version.id` from `store_inspect` against the deployed
version of its Store host in Cloudflare.

Each host uses its environment's vault, blob bucket, tracking credentials, and
existing session signer. The Store reaches Git packs through the kernel. The
Builder has its own code loader and script entrypoints. Both hosts use private
kernel bindings for assets and dispatch. Dispatch still uses the environment's
outbound Worker for app calls.

If a transfer returns Store to the kernel, its busy objects defer for the
kernel's 30 minutes, longer than a refused call is sent again. Hurry a Store
change there with the command above. An immediate kernel update can interrupt an
active Builder in that configuration.

### Store and Builder deployment rehearsal

`deno run -A bin/stage-yak-objects.ts` builds the kernel and the separate Store
and Builder entries using the deploy build's esbuild settings. It uses the
staging config's Cloudflare account and Wrangler's existing login. It creates
three disposable Workers, uses the Store and Builder graph doors to write
fixture rows, transfers the two SQLite namespaces to their receiving Workers,
updates each receiving Worker, then transfers the namespaces back. It checks the
object IDs and the rows at each step and removes the disposable Workers. The
rehearsal uses ordinary Workers deploy, request and SQLite usage on the existing
account. The fixture uses a shorter Builder deferral deadline.

A receiving Worker applies a `transferred_classes` migration for the existing
namespace ID. Keep the class name, binding name and each `idFromName` input.
Cloudflare follows the namespace from existing bindings. Subsequent uploads of
callers name the current owning script. Capture the kernel artifact and each
namespace's inventory before a transfer. To return a namespace, upload the
kernel artifact with a `transferred_classes` migration from the current owner
and a local binding for the returning class. Retain the kernel's environment
bindings and assets. Check the namespace ID and the inventory with stored data
after the return. Cloudflare version rollback cannot reverse a namespace
transfer.

[Cloudflare's transfer migration documentation](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/#transfer-migration)

## Workers Builds

A push to `main` deploys, through Cloudflare Workers Builds — not through a
GitHub Actions workflow. Builds clones the repo itself and mints its own API
token, so no Cloudflare credential that can deploy exists in this repo, on the
Actions runner, or in a GitHub secret. The gate reads no Cloudflare credential
at all.

Nothing gates that push. `.github/workflows/gate.yml` runs `deno task check` and
`deno task test` in process, and it reports what it finds: a red test is a bug
to fix, not a deploy held back. T-37197 briefly promoted a gated `deploy` branch
instead; it was reverted the same day (M-37262).

The dashboard settings, in full (Workers & Pages → `yak` → Settings → Builds):

| setting                 | value                                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository              | `yak-sh/yak` (Cloudflare GitHub App)                                                                                                                                                                                                                                                                                                      |
| Production branch       | `main`                                                                                                                                                                                                                                                                                                                                    |
| Root directory          | `workers/yak`                                                                                                                                                                                                                                                                                                                             |
| Build variable          | `SKIP_DEPENDENCY_INSTALL=1`                                                                                                                                                                                                                                                                                                               |
| Build command           | `../../bin/build-yak install`                                                                                                                                                                                                                                                                                                             |
| Deploy command          | `../../bin/build-yak deploy`                                                                                                                                                                                                                                                                                                              |
| Build watch paths       | include `workers/yak/**`, `packages/**`, `src/**`, `apps/home/copy.json`, `plugins/yaks-app/persona/**`, `deno.json`, `deno.lock`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, `bin/build-yak`, `bin/build-tools`; exclude `**/*_test.*`, `**/README.md`, `.github/**`, `bench/**` (@yaks/admin/watched `WATCHED`) |
| Non-production branches | build only; previews off (below)                                                                                                                                                                                                                                                                                                          |

Worker Previews give a branch its own URL, and since Cloudflare's 2026-09-22
launch each preview gets its own Durable Object namespace
(https://developers.cloudflare.com/workers/previews/). They are off: a preview
would share production's D1, R2 and KV, as below. Turning them on for `yak`
means a `previews` block in wrangler.toml and `npx wrangler preview` (Wrangler
4.135 or later), and these hold for us: D1, R2 and KV bind by id, so a preview
shares production's rows and objects unless it names its own; service bindings
call the production Worker; queue consumers and cron triggers stay on
production, so no job or build alert runs in a preview; and a preview is one
hostname, while yaks.app serves each space at `<space>.<APEX>`, so spaces need a
wildcard below the preview's hostname.

A push outside the watch paths deploys nothing: no build check, no version, and
nothing for the deploy catch-up to time (`bench/deploys.md`).

The kernel captures the toolkit catalog and sends it with each compiler job.
Jobs carry `x-yak-compiler-job: 1` and a JSON body of `{ask, catalog}`; the
compiler Worker streams that body to its container and preserves its response.
Catalog transpilation is reused from the restored Deno cache between builds.
Package changes update the kernel without changing the compiler Worker's bundle.

The build command installs Deno, pnpm and the workspace's node_modules only
(`bin/build-tools`); a Workers Build runs neither `deno task check` nor the
tests. `SKIP_DEPENDENCY_INSTALL=1` disables Builds' automatic install
([build image variables](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)).
Deno lives under npm's restored cache directory and pnpm's packages in its
default store, both of which Builds saves after the build command and before the
deploy command
([build caching](https://developers.cloudflare.com/workers/ci-cd/builds/build-caching/)).
pnpm is the version package.json's `pnpmVersion` pins, also named as
`packageManager` so Builds' setup fetches it for the tracker's automatic install
(the image's older pnpm cannot read pnpm-lock.yaml). `bin/build-yak deploy`
repeats the dependency check, which installs nothing when
`node_modules/.pnpm/lock.yaml` already matches `pnpm-lock.yaml`. Deploy mode
generates web assets and the compiler catalog together with the install. Sibling
bundles and the deploy pre-flight check (`superseded`) start once node_modules
is ready; the kernel bundle also waits for its catalog. Uploads wait for all
generated files and the guard. Each changed sibling's upload runs as its own
preparation allows. The kernel activates after all succeed. Each sibling is
bundled locally and compared with its fully serving deployment's
`inputs:<sha256>` annotation. The full digest is encoded as base64url, fitting
Cloudflare's 50-character deployment summary; the version annotation also
retains the full commit on its next line. A truncated hex annotation from an
earlier release is read from its sole serving version, then that same version's
deployment summary is refreshed once with the compact digest. The digest covers
every upload module, the inputs of each container image the sibling runs (its
Dockerfile and the files that copies, @yaks/cloudflare upload.ts `images`), its
configuration, Wrangler pin and environment. A matching sibling stays serving
without another upload; changed inputs, an unreadable deployment or a release
without the annotation upload normally. The compiler image has its own
`inputs:<sha256>` registry tag, covering its Dockerfile and the files that
copies. A changed compiler Worker reuses that image; only a missing image tag
builds and pushes it. A changed sibling uploads its prepared modules and source
maps through a temporary config beside the original, preserving its bindings and
naming the registry image. Wrangler bundles no second time and rolls the image
out without rebuilding it. When a sibling's image can't be made, the version it
serves stays, the rest of production goes live, and the deploy then fails naming
it; a sibling with no version serving stops the deploy. Workers Builds has
Docker for changed compiler images. The kernel is compared the same way
(@yaks/cloudflare siblings.ts `mainStep`): its bundled modules (not source maps
or the metafile), its `public/` assets, its configuration, flags, Wrangler pin
and the executor it binds. Its version's annotation keeps the commit and
`began:` lines first and ends with `inputs:<hex sha256>`. A push that changes
nothing the kernel runs (a test, a probe, a package it doesn't bundle) builds
the same bytes, so instead of a new version, which would start every isolate
cold, the door deploys the serving version under the new commit's message, and
the guard, the deploy catch-up and `yak admin deploys` see that commit live. The
catch-up times no such deploy: its version says when the commit that made it
began. `bin/build-yak` with no argument still runs the check and the workers
tests by hand. Within a build, a Wrangler deploy whose Cloudflare call fails for
a moment (a 5xx, the containers API's internal error, a version not yet readable
after its upload, a spent or refused asset upload session) runs again, three
attempts in all (@yaks/cloudflare steps.ts `runStep`). A push's build that fails
is started once more through the `BUILD_HOOK` deploy hook
(@yaks/cloudflare/build-events), since most failures are the network's. The
queue reports each failed production build to the tracker before acknowledging
it, including failures of deploy-hook builds. Each occurrence carries its build
link and, when the logs API answers, a redacted diagnostic. The build UUID
identifies a redelivery. The box's
[deploy catch-up](../../packages/admin/README.md#the-deploy-catch-up) starts
main's build through a deploy hook of its own when main's head is still not live
3 minutes after it landed with no build under way. It retries refused hook
requests with backoff. If the hook keeps refusing, it uses
`bin/build-yak production` on the box to run this same deploy for production. A
head whose push build failed has 15 minutes for the kernel's rebuild before the
catch-up acts.

Builds run on watched-path pushes and finish in any order. The deploy guard
(@yaks/cloudflare/guard) lets a completed build deploy unless a newer commit is
already live, so a commit goes live only when it equals or descends from what
serves. It reads live versions beside preparation, then again right before the
step that puts a version live and before each retry, since another build can go
live while this one prepares, uploads or waits. `wrangler deploy` uploads and
goes live in one call, so each Worker deploys in three steps (`staged`):
`versions upload` makes a version that serves nothing, `versions deploy` puts it
live once the guard has looked, and `triggers deploy` applies its crons, routes
and queue consumers. No Worker goes live until Cloudflare has accepted every
upload of the build, so a refused one leaves the previous code serving. A
pending Durable Object migration, which only `wrangler
deploy` applies, deploys
in one step. A push to main does not stop a completed build from deploying. A
build behind a newer live version deploys nothing, leaves the newer one serving
and says why in its log; nothing is put back after a deploy. The public gateway
(`yak-front`) is promoted after the kernel, including a re-promotion when its
bytes are unchanged, so its service bindings pick up that kernel. Its
preparation overlaps the dependencies and kernel build. `admin_deploys` observes
`/_yak/version` through the public gateway and names both responding Worker
versions, beside the kernel promotion history. The stateless version response
loads no router or Durable Object and is never cached; a promotion by itself is
not evidence of what the gateway serves.

Before a kernel goes live, the deploy stores its content-named browser modules
in R2, beside the kernel's upload, and the compiler's catalog by the digest of
its `toolkit.json`. Two kernels can answer the compiler's assets side by side
while a deploy rolls out, and a compile that reads one's digests and the other's
catalog takes the catalog those digests name from R2. Current modules still come
from static assets. A module absent from the current release can be served from
R2 at the same URL with its original bytes. The `platform-module-retention`
lifecycle rule expires objects under `.platform-assets/` in each blob bucket 30
days after upload. If a module has expired, the page saves its visible view with
the service worker and reloads once at its current address. Operator drafts use
the synced draft store and its local recovery copies.

A deploy also keeps each Worker's source maps in the `yak-blobs` bucket, under
`.source-maps/<worker>/<commit>.json.gz` (about 5 MB for the kernel), so
`bug_show` can name the source line of a stack frame from a version that no
longer serves. The `source-map-retention` lifecycle rule expires them after 30
days.

Cloudflare refuses an upload whose maps pass 15 MiB gzipped, so `bundle.ts`
leaves the sources' text out of them; Git holds it at the commit.

The sandbox tools use the Cloudflare provider in
[@yaks/sandbox](../../packages/sandbox/README.md#cloudflare-containers).
`sandbox.ts` checks allowances, supplies the caller's scoped grant, and counts
container seconds; the provider owns container RPCs and lifecycle. Grants and
the meter remain platform concerns.

The sandbox uses `sandbox/base/Dockerfile` as its complete image, pushed to the
registry once per version of that file as `yak-sandbox:base-<its hash>`.
`sandbox/base.ts` provisions a changed toolchain explicitly, before its registry
pin is landed. The CLI sources travel with the live Worker instead of the image,
so a CLI change adds no Docker work to a deploy.

The image also holds what a checkout of the yak repo needs before its first
test: pnpm and its store, the pinned SQLite, and Deno's cache with the
TypeScript compiler, all from the Dockerfile's `YAK_COMMIT`. A later commit
downloads only what changed since. They are under `/root/.cache`, which a
snapshot leaves out, so a woken sandbox has its image's own; `bin/installed` has
a checkout install again when a package it links to is gone.

`yak-sandbox` has a second class, `Coder` (the kernel's `CODER` binding), for
linked machines that work on the yak repo. It is the same object over
`sandbox/coder/Dockerfile`: the published coder image (workers/machine), which
holds the repo's checkout, git objects, packages and caches, with Cloudflare's
control server added. It runs on `standard-4`. `sandbox/base.ts` provisions this
image too. At each start `yak-coder-start` gives a new sandbox its own copy of
the checkout at `/workspace`. A snapshot leaves out files the image has, so the
copy is what lets work come back whole on a later image. After an image change,
the next `bin/workspace-dependencies` links the packages again.

## Store traces

Store requests are recorded in memory. Only requests reading or writing more
than 10,000 SQL rows, requested captures, and ordinary samples are delivered to
`yak-errors`; an unselected request performs no additional SQL or delivery. An
automatic over-the-line capture is admitted at most once per operation and name
per rolling hour in each Store incarnation. Suppressed repeats are counted in
memory and carried as `repeats{n}` on the next delivered root span. Requested
and sampled captures retain their independent N and rate bounds. The quota
resets on eviction and is never stored in app rows. Defects have independent
intake and do not consume the trace allowance. The independent
[tracker](../tracker/README.md) stores the trace and its separately addressed
spans and metric components.

A platform admin can arm a capture without generating app traffic:

```sh
yak store_trace --space yourname --app notes --next 3 --rate 0.001
```

`next` is 0..100 and `rate` is the probability of retaining an ordinary request.
Both apply to the current Store incarnation and reset on eviction. The reply
reports whether the queue producer is available. The control request is not a
sample and does not consume `next`; HTTP, socket messages, and alarms do.
Ordinary sampling defaults to zero until its rate is set. The Store learns a
space's global eid from explicit kernel setup/control so alarms can route to
that tracker without polling the directory. A pre-existing Store without that
scope needs explicit setup/control before an alarm capture can be delivered.

The account holds `yak-errors` and the independent tracker Worker; the producer
binding in `wrangler.toml` sends defects and traces to that queue. Without the
binding, trace samples are discarded rather than writing into the app Store.
Each delivered trace chunk carries `during.space` on every entity, and immutable
ids make queue redelivery safe. The request's span counts close before delivery
and do not include delivery. The Store keeps delivery alive in the background
without waiting for the queue to acknowledge it before returning the response.

Defects go to the platform graph of
[the independent tracker](../tracker/README.md). This includes an exception
nothing caught, a break the router or a job catches, a Store's own, a connector
tool's, and a Workers Build that failed (@yaks/cloudflare/build-events, fed by
the `yak-builds` queue's event subscription). Every catch reports where it
happened through `defects.ts`. The runtime wraps the gateway, service
entrypoints and Durable Object lifecycle methods to report escaping failures.
The [`@yaks/tracker` reporter](../../packages/tracker/README.md) sends the first
sample immediately, then one repeat sample with its hit count per ten-second
window. `waitUntil` retains the window after the response. A new bug sends mail
through the tracker independently of the kernel.

Each defect carries its tags (`tool`, `space`, `app`, `client`, `store`,
`request`) and the person's eid as `user_id`, with `account` set to `person` or
`test` (@yaks/platform/bots). Space and app slugs are tags; platform defects
stay in the platform tracker. The commit is the Workers version id and
`ENVIRONMENT` records `production` or `staging`. A refusal of the caller's input
is never sent. Tests and `wrangler dev` without an `ERRORS` binding send
nothing. Wrangler preserves function names in the minified bundle. To prove a
deploy's failures arrive, a test account POSTs `/api/defect` at the apex: that
is a defect tagged `tool:canary`, `account:test` (mcp.ts `canary`).

An app-worker timeout includes the kernel version, caller, stage at the deadline
and send and response-header times for each dispatch attempt.
`dispatch_timing.started` is Unix time in milliseconds. Send and header times
are milliseconds since that start. In Cloudflare Workers Traces, find the
receiving invocation by `yak.dispatch.id` from the occurrence's `dispatch_id`
tag and `yak.dispatch.attempt` (numbered from 1). The invocation records CPU and
wall time and contains the runtime's binding and fetch spans.
`yak.dispatch.first_fetch` records the first fetch handled by that wrapper
instance. A warm-up request counts as a fetch. New uploads and rewrapped scripts
enable native traces for every invocation, which adds to Cloudflare's
observability ingestion.

**Update the dashboard Deploy command to `../../bin/build-yak deploy`.** The
previous `npx wrangler deploy` bypasses the repo's deploy wrapper; changing the
wrapper alone cannot change that dashboard setting. Build and deploy are
separate shell commands, so deploy mode restores Deno's path before it runs
`deno task deploy:yak`. The wrapper passes `--message "<sha> <subject>"` from
`git log -1`, making `annotations["workers/message"]` identify the deployed
commit. `yak admin deploys` estimates older, unannotated versions from commit
times and marks that estimate in its output.

The incident commands, using this box’s Wrangler/GitHub login. `--as` names the
yaks.app account the act is recorded under; without it the act is the configured
person’s own. An agent acts as the platform’s admin person (`admin@bot.yak.sh`,
seeded into the directory), so the owner’s name stays on what he did himself.

```sh
yak admin deploys --as admin@bot.yak.sh
yak admin errors --as admin@bot.yak.sh
yak admin tail --as admin@bot.yak.sh
yak admin rollback [version] --as admin@bot.yak.sh
yak admin revert <sha> --as admin@bot.yak.sh
yak admin move --rehearse --as admin@bot.yak.sh  # every store rehearses the mover's rules
```

Support in a person’s space goes through the platform role, never a seat. The
platform’s admin, an owner of `yak`, stands as an owner in every space without
being a member of it: at every tool door (tool.ts `roleIn`), on a space’s
Connections page and the page graph’s door (reach-door.ts `standing`), in an app
store’s commands, scheduled ones included (@yaks/store/caller-standing), and in
the directory’s connection guard (@yaks/connections/access). So
`--as
admin@bot.yak.sh` changes an app’s settings, releases it, reads and
repairs its store and asks for its connections in any space, each act recorded
as the admin through the call’s session. Nobody joins a person’s space to help
in it, and no bot account is added as a member. Only a space’s own owners delete
or restore the space itself. A key for a space’s connection is asked for with
`store_connection_need`, then saved from 1Password as the Connections page saves
a pasted one:

```sh
yak command store_connection_list --space <space> --as admin@bot.yak.sh
yak admin key <connection eid> 'op://Vault/Item/credential' --as admin@bot.yak.sh
yak admin key <connection eid> --fields '{"client_key":"op://Vault/Item/username","client_secret":"op://Vault/Item/password"}' --as admin@bot.yak.sh
```

An account’s credential is a connection in the CLI’s graph, never a token file;
`yak auth --as <account>` signs one in without a browser. An app’s own MCP
address is a connection of its own, since a token granted for it opens that door
alone: `yak auth https://printbound.net/mcp --as <name>@bot.yak.sh` signs a bot
in to it the same way. Shep, the Task Graph operator, holds `shep@bot.yak.sh`,
seated in the spaces we run so agents use their apps as him (the
`secrets-and-connections` skill); that is a seat for using an app, not for
support.

`deploys` joins uploads to deployments and reads each commit’s `BOUNDARIES` from
`packages/admin/migration-boundaries.ts` (`MARKS` in older commits). Rollback
retains every boundary main has carried, even after its deployment ages out of
Cloudflare’s history. This conservatively includes failed builds. A secret
change's version has no message and carries the commit of the upload it copied,
the one just before it (`sourceOf`, which deploy catch-up reads too when such a
version serves); once that upload ages out of the list, the copy's commit is
inferred, which refuses rolling back to it but to no other version. An inferred
commit or incomplete migration history cannot authorize rollback. `errors` reads
every unresolved platform bug (not resolved or archived), however old, newest
first, through the tracker's signed door. There is no time window by default;
`--since` optionally narrows by last seen. The header counts the matching bugs
and each line gives lifetime counts. The tracker connection in this box's config
supplies the URL and signing key. `tail` watches live traffic, using the box's
GNU `timeout` to stop Wrangler and its launcher together.

`revert` requires main to match its remote, creates a fresh worktree, and uses
the same primitive as `task land` to publish. It returns after the push; main's
CI and Workers Builds run asynchronously and report failures. No pre-land gate
or deployment wait holds the caller. A failed worktree is kept for inspection.
Neither a rollback nor a revert undoes migrated data.

The box's deploy catch-up times every deploy from push to live and reports
deploys that got slower as their own bug; main's gate times none of it. How, and
what a deploy's time is made of, is [deploy timing](../../bench/deploys.md).

## Everything set by hand

A deploy creates nothing on the account and holds no secret. Every piece of
configuration a person does by hand, production and staging alike, is one of
these three tables; each row says where it is set and what is missing without
it. Values never appear here or in the repo.

Inbound mail is captured before routing or acknowledgement in private R2 keys
`mail-source/<encoded-recipient>/<sha256>.json`. Administrators can list a
recipient's prefix and read a capture directly from the `BLOBS` bucket;
`sources` and `attachments` in the manifest name private
`mail-source/bytes/<sha256>` keys holding the exact original bytes. Email
Routing captures the original MIME and transport envelope. Resend captures the
signed webhook body, complete receiving API responses and attachment bytes. The
captures remain even when an app cannot accept an attachment, a mailbox refuses
delivery, or the Operator handles the message. They have no public file route
and no automatic expiry; app trash or deletion does not remove them.

Mail uses the portable `@yaks/mail` sender selected by `MAIL_VIA`, from those
the mail providers `config.ts` names (`posts`) lend: `@yaks/cloudflare-mail` and
`@yaks/resend`, each a plugin whose options name the Worker's secrets and
bindings, and no other module of the Worker names a provider. The same plugins
lend the reader of a provider's signed notices at `POST /mail/<via>` and the
arrival `mail-arrivals.ts` reads Email Routing's letters with (`ARRIVAL`). When
unset, platform letters use Cloudflare's REST sender and apps and Operators use
the `MAIL` binding. `MAIL_VIA=resend` selects Resend for each. The platform
connections hold a `sending_access` key for `yaks.app` as `RESEND_TOKEN` and a
separate key for `bot.yak.sh` as `RESEND_PLATFORM_TOKEN`.
`RESEND_WEBHOOK_SECRET` authenticates signed receipts at `POST /mail/resend`;
the same endpoint queues signed `email.received` events for the box duty.
`RESEND_BOX_BRIDGE_SECRET` authenticates that duty at `/mail/resend-box`. In the
box's `@yaks/resend` options, set `box.url` to the platform URL and reference
the local vault for `box.secret` and `box.token`. When a completion takes longer
than a few seconds, the platform can open its response while storage finishes.
The box opts in and waits for the final `{"ok":true}` before discarding its
pending sending key. Older boxes still get a response only after the completion
is stored. Only the box uses the full-access Resend credential. A verified
domain's sending-only key is restricted to that domain and sealed in the Worker
vault. Delivery receipts fill Message-IDs and record what became of each letter
(arrived, held up, bounced, marked as spam) in app, Operator and platform mail.
`RESEND_API` and `MAIL_FETCH` replace only the HTTP boundary in probes.
Staging's `MAIL_SINK` redirects every recipient and removes copies for either
provider. Missing Resend credentials never fall back to Cloudflare. Every
platform letter (a sign-in code, an invitation, a review request) is a letter
row in the directory, one for each reader (`mail-host.ts`), which the
directory's `mail_post` sends as an app's letter is sent; the sign-in door reads
the letter's bounce back for a few seconds to say it on the card.

Production selects Resend (`MAIL_VIA = "resend"` in wrangler.toml); staging
leaves it unset. Both `bot.yak.sh` and `yaks.app` are verified sending domains
in Resend. A deployment on another apex verifies that apex with Resend before
selecting it. Reply-tracking mailboxes also need the
[Message-ID receipt bridge](../../packages/mail/README.md#choosing-a-sender-by-name).
Receiving remains on Email Routing until Resend's MX, signed webhook, body and
attachment retrieval, and durable acknowledgement path are configured and
proved. Existing queued letters and receiving cursors are retained.

**yaks.app's own keys** — the platform's speech, model, Resend sending, Telnyx
and added Stripe keys are connections of its own space, `yak`, used by its
`platform` app under the name the table below gives each one
(@yaks/connections/platform-keys).

Import a key already held by the Worker with the platform admin account.

```sh
yak command platform_connection_import --binding OPENAI_VOICE_KEY --as admin
```

The Worker reads the same-named binding and seals it into the connection. For an
OpenAI binding, `--project <ID>` issues a service-account key in that project
using `OPENAI_ADMIN_KEY` from the platform vault or Worker. If the connection
already serves, the command preserves it. A Worker secret can be removed once
the command confirms `workerMatches: true`. Tool arguments and results carry
binding names, project IDs and status only.

An OAuth client pasted into one of those connections (`GOOGLE_SIGNIN`,
`APPLE_SIGNIN`, `INATURALIST_CLIENT`) serves once it is kept as a client. Run
this again after a new one is pasted.

```sh
yak command platform_client_import --binding APPLE_SIGNIN --as admin
```

Call a provider that only the platform admin uses, such as App Store Connect,
through its connection. The key stays in the vault, and each binding takes only
the calls listed for it (@yaks/connections/platform-credentials).

```sh
yak command platform_connection_request --binding APP_STORE_CONNECT \
  --url 'https://api.appstoreconnect.apple.com/v1/apps' --as admin
```

`TELNYX_API_KEY` takes only reads, of port requests, numbers' settings, Call
Control applications and outbound voice profiles, and the check of whether a
number can move. A person files a port themselves, in Telnyx's portal.

Order photos use the same `OPENAI_API_KEY` and `OPENAI_MODELS_KEY` as customer
image and model calls. Before enabling uploads, confirm data sharing is off for
both projects in
[OpenAI's Data controls](https://platform.openai.com/settings/organization/data-controls).
Photo requests go to OpenAI on those projects, with Responses storage and web
search disabled, through the hosted executor where it is bound, so a kernel
deploy doesn't cut one off (@yaks/serving/app-inference `lending`,
`confidential`). The executor is given no photo bytes: the frozen request names
each original, and the kernel's `read` reads it again from the app's files as
the call runs, so a photo past its expiry or erased is gone for a call still
waiting too (model-inputs.ts `reread`). The existing `using.zdr` field selects
that route.

When nobody holds the key and the platform cannot issue it, request the key with
`connection_need` on that space and app.

```sh
yak command store_connection_need --space yak --owner yak --app platform \
  --integration elevenlabs --binding ELEVENLABS_API_KEY --as admin
```

For an OpenAI paste request, use `--integration openai-api --separate` with the
binding for that project.

The owner pastes the key once at
`https://yaks.app/manage/connections?space=yak`, and it is kept in the vault
like any space's. Each isolate reads these connections (@yaks/connections
`keysOf`) over the Worker secret of the same name, again once a minute, so a
pasted key serves within a minute and needs no deploy; the Worker secret answers
only until its connection is given, and is deleted once it serves
(`npx wrangler secret delete <NAME>`). Speech, the Operator's object
(`build.ts`), `./api/ai`, mail and phones use the connection keys. The
directory's mail effects read the keys through its in-process graph door.

**Secrets** — `npx wrangler secret put <NAME>` from `workers/yak` (add
`--env staging` for staging); locally a `.dev.vars` line.

| name                                                             | required              | value                                                                                                                                                                                                                                                                                                                                                                                                               | without it                                                                                                                           |
| ---------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `SESSION_SECRET`                                                 | yes                   | any long random string                                                                                                                                                                                                                                                                                                                                                                                              | no session verifies, no sign-in code is issued                                                                                       |
| `TRACKER_SECRET`                                                 | yes                   | the independent tracker's signing key, shared with its scoped service door                                                                                                                                                                                                                                                                                                                                          | app failure reads and archive/resolve cannot reach the tracker                                                                       |
| `MAIL_TOKEN`                                                     | Cloudflare            | Cloudflare Email Sending API token, for the Worker's own account (`CF_ACCOUNT`)                                                                                                                                                                                                                                                                                                                                     | sign-in code letters do not send                                                                                                     |
| `RESEND_TOKEN`                                                   | Resend                | platform connection with a sending-only key restricted to `yaks.app`                                                                                                                                                                                                                                                                                                                                                | app and Operator mail waits                                                                                                          |
| `RESEND_PLATFORM_TOKEN`                                          | Resend                | platform connection with a sending-only key restricted to `bot.yak.sh`                                                                                                                                                                                                                                                                                                                                              | platform mail, including sign-in codes, waits                                                                                        |
| `CF_ANALYTICS_TOKEN`                                             | yes                   | API token, **Account · Account Analytics · Read** (see Analytics)                                                                                                                                                                                                                                                                                                                                                   | the meter and Visits report counts are off                                                                                           |
| `CF_WORKERS_TOKEN`                                               | yes                   | API token, **Workers Scripts, D1, R2, Vectorize · Edit; Connectivity Directory · Bind** (see App bindings)                                                                                                                                                                                                                                                                                                          | an app's files deploy, its `worker.js` does not; no space gets a tunnel                                                              |
| `BUILD_HOOK`                                                     | prod                  | deploy hook URL for `main` (Workers & Pages → `yak` → Settings → Builds)                                                                                                                                                                                                                                                                                                                                            | a failed push build is filed, never built again                                                                                      |
| `BUILD_LOG_TOKEN`                                                | prod                  | user-owned Cloudflare API token (My Profile → API Tokens) with **Workers CI · Read** on this account, kept in 1Password as "Cloudflare build logs"; the Builds API refuses an account-owned one                                                                                                                                                                                                                     | the failed-build report links to its log but has no step or error summary                                                            |
| `CF_TUNNEL_TOKEN`                                                | tunnels               | API token, **Cloudflare Tunnel · Edit; Connectivity Directory · Admin**                                                                                                                                                                                                                                                                                                                                             | connect and rotate on a platform-made pair answer 503; disconnect and restore keep working; purge waits                              |
| `CF_HOSTNAMES_TOKEN`                                             | domains               | API token, **Zone · SSL and Certificates · Edit** on the zone in `CF_ZONE`                                                                                                                                                                                                                                                                                                                                          | `domain_attach` refuses, saying so                                                                                                   |
| `CF_REGISTRAR_TOKEN`                                             | domains               | API token on `CF_ACCOUNT`, **Account · Registrar · Edit; Zone · Zone · Edit; Zone · DNS · Edit** on all zones of the account; the account needs a default payment method, which Cloudflare charges at cost                                                                                                                                                                                                          | `domain_search` and buying a domain refuse, saying so; paid orders wait until it is set                                              |
| `CF_TENANT_UNIT`, `CF_TENANT_TOKEN`                              | managed domain DNS    | Tenant `unit_tag` and a scoped Tenant Admin API token permitted to create standard accounts in that unit and manage full zones and DNS in the created accounts                                                                                                                                                                                                                                                      | New customer domains keep their DNS provider                                                                                         |
| `DOMAIN_DNS`, `DNS_NAMESERVERS`, `DNS_CONTACT`                   | managed domain DNS    | `bunny` puts newly connected domains' DNS at Bunny; the two nameservers, in names of our own, comma separated; and the contact address each zone gives. Bunny's key is `BUNNY_DNS_KEY`, a connection of the `yak` space with every DNS zone permission. Where the nameservers are names in the zone `CF_ZONE`, that key and `CF_DNS_TOKEN` also keep an hourly copy of that zone at Bunny (@yaks/directory/standby) | New customer domains go to the tenant accounts above                                                                                 |
| `REDIRECT_ADDRESSES`, `REDIRECT_KEY`                             | managed domain DNS    | the addresses of the redirect host (@yaks/redirect), comma separated, and the bearer it fetches `/api/redirects` with                                                                                                                                                                                                                                                                                               | No domain can be connected at Bunny                                                                                                  |
| `DOMAIN_CONNECT_KEY`                                             | managed domain DNS    | an RSA private key (PKCS #8 text) that signs links to a DNS provider; its public half is published hourly at `_dcpubkeyv1.yaks.app`. A connection of the `yak` space                                                                                                                                                                                                                                                | people copy the records by hand                                                                                                      |
| `REALTIME_APP`, `REALTIME_TOKEN`, `TURN_KEY`, `TURN_TOKEN`       | voice                 | the platform's one Cloudflare Realtime SFU app id and secret, and its one TURN key id and token (1Password, "yaks.app Realtime …")                                                                                                                                                                                                                                                                                  | every app's `./api/rtc/` answers 503 `voice_off`                                                                                     |
| `STRIPE_KEY`                                                     | billing               | restricted Stripe API key with every permission packages/stripe/README.md "Key permissions" lists (Invoices Read included: a subscription is read with its latest invoice); config.ts `payments` hands it to @yaks/stripe as its `key`                                                                                                                                                                              | billing doors say the paid tier is not switched on                                                                                   |
| `STRIPE_WEBHOOK_SECRET`                                          | billing               | `whsec_…` of the **Your account** destination (see the billing section); @yaks/stripe verifies `POST /stripe/webhook` with it                                                                                                                                                                                                                                                                                       | events go unread and are filed where the owner sees them                                                                             |
| `STRIPE_CLIENT_ID`                                               | selling               | a `[vars]` line, not a secret: the platform's Connect OAuth `client_id` (`ca_…`, live or sandbox to match `STRIPE_KEY`); config.ts `payments` hands it to @yaks/stripe as its `client`, and a seller connects an account they already have through it                                                                                                                                                               | the Selling page offers only a new account                                                                                           |
| `STRIPE_CONNECT_WEBHOOK_SECRET`                                  | selling               | `whsec_…` of the **Connected accounts** destination (see the Connect section); sell.ts verifies `POST /stripe/connect` with it                                                                                                                                                                                                                                                                                      | `POST /stripe/connect` answers 503; selling otherwise works                                                                          |
| `PHONE_SENDER`                                                   | texts                 | a `[vars]` line in wrangler.toml, not a secret: the phone and `number` every platform text goes from, and the only number a text signs up at, e.g. `{ via = "telnyx", number = "+18557292688" }`, and `retiring` numbers it sent from before, which still answer replies and STOP; a space's `sender{via}` beside `phone{number}` overrides it                                                                      | nothing texts or calls                                                                                                               |
| `PINNACLE_API_KEY`, `PINNACLE_SIGNING_SECRET`, `PINNACLE_NUMBER` | texts                 | Pinnacle send key, webhook secret and default sending number; receive at `/pinnacle/webhook`                                                                                                                                                                                                                                                                                                                        | Pinnacle is unconfigured                                                                                                             |
| `VOIPMS_USERNAME`, `VOIPMS_API_PASSWORD`, `VOIPMS_NUMBER`        | texts                 | voip.ms platform account and default number; personal connections keep their own credentials                                                                                                                                                                                                                                                                                                                        | voip.ms platform sender is unconfigured                                                                                              |
| `TELNYX_API_KEY`                                                 | texts                 | platform connection with the Telnyx API key. `TELNYX_PUBLIC_KEY` in `[vars]` verifies webhooks                                                                                                                                                                                                                                                                                                                      | the Operator sends no texts and the opt-in still saves                                                                               |
| `TEXT_SIGNUP`                                                    | texts                 | `on` signs up a stranger who texts `PHONE_SENDER`'s number, puts that number's QR code on invite pages, and lets the sign-in card take a US mobile number and text it the code; set once its toll-free verification covers it (T-138775)                                                                                                                                                                            | a stranger's text is left unread, invites offer the letter alone, and the sign-in card asks for an email                             |
| `DEEPGRAM_API_KEY`                                               | speech                | Deepgram API key, a platform key (above); `SPEECH_FLOOR` in `[vars]` is the account credit below which speech pauses while it is a pilot                                                                                                                                                                                                                                                                            | `./api/speech` answers 503 and calls to the Operator are not answered                                                                |
| `OPENAI_VOICE_KEY`                                               | speech                | OpenAI key of the "yaks.app voice" project, which may use only its voice models and spend $10 a month; a platform key (above)                                                                                                                                                                                                                                                                                       | an Operator set to an OpenAI voice is not answered on a call, and its voices are not offered                                         |
| `ELEVENLABS_API_KEY`                                             | speech, sound effects | yaks.app's own ElevenLabs key, metered on the space's budget; a platform key (above)                                                                                                                                                                                                                                                                                                                                | a space speaks through ElevenLabs only with its own connection                                                                       |
| `GOOGLE_VERTEX_SERVICE_ACCOUNT`                                  | models, speech        | the `justyaks` Google Cloud service account's JSON key, on its credits; a platform key (above). Vertex AI's Gemini models answer with it (@yaks/vertex-ai), and Google's voices hear and speak with an hour's token it is exchanged for (@yaks/serving/speech-account `MINTS`)                                                                                                                                      | Gemini is not offered, and Google's voices and Gemini 3.8 Live are not either                                                        |
| `GEMINI_API_KEY`                                                 | speech                | a Gemini API key of the `justyaks` Google Cloud project, a platform key (above); @yaks/speech's `GEMINI` talks with it                                                                                                                                                                                                                                                                                              | Gemini Live 1 and Gemini Live Duplex 1 are not offered                                                                               |
| `VOICE_RELAY`, `VOICE_RELAY_KEY`                                 | voice rooms           | the `https://` address of the Discord voice relay (@yaks/discord-voice) and the bearer its joins carry; both put by `packages/discord-voice/deploy.sh`                                                                                                                                                                                                                                                              | the Operator's `voice_join` says voice rooms are not set up                                                                          |
| `VAULT_KEY`                                                      | yes                   | 32 random bytes in base64 (`openssl rand -base64 32`); never changed; lost, `yak vault restore` fills a new database under a new one                                                                                                                                                                                                                                                                                | the connections page says keys cannot be saved here                                                                                  |
| `PUSH_VAPID_KEY`                                                 | push                  | the JWK of a P-256 private key, minted once per deployment (`vapidKey()` in @yaks/push); changing it ends every browser's subscription                                                                                                                                                                                                                                                                              | the Operator page offers no browser notifications                                                                                    |
| `MAIL_SINK`                                                      | staging               | the owner's address                                                                                                                                                                                                                                                                                                                                                                                                 | staging letters go to their intended recipients                                                                                      |
| `META_CONVERSIONS_TOKEN`                                         | optional              | a Conversions API token for the dataset `META_DATASET` names (Events Manager > the dataset > Settings > Conversions API > Generate access token)                                                                                                                                                                                                                                                                    | Meta is told of no page seen or sign-up (@yaks/visits/meta-ads)                                                                      |
| `OPENAI_APPS_CHALLENGE`                                          | optional              | the token OpenAI's apps directory issues                                                                                                                                                                                                                                                                                                                                                                            | `/.well-known/openai-apps-challenge` 404s                                                                                            |
| `CIMD`                                                           | optional              | `on` (default when unset) or `off`                                                                                                                                                                                                                                                                                                                                                                                  | nothing; `off` stops claiming Client ID Metadata Documents                                                                           |
| `ANTHROPIC_API_KEY`                                              | optional              | the platform's Anthropic API key, for product use only (providers.ts); a platform key (above)                                                                                                                                                                                                                                                                                                                       | without `OPENAI_OPERATOR_API_KEY` either, the Operator runs on `@cf/zai-org/glm-5.3`; a `claude-*` model is refused as a missing key |
| `OPENAI_API_KEY`                                                 | models                | OpenAI key of the "yaks.app images" project, which may use only the GPT Image 2.5 and 2.6 models and spend $20 a month; a platform key (above)                                                                                                                                                                                                                                                                      | an app's GPT Image asks are refused                                                                                                  |
| `OPENAI_OPERATOR_API_KEY`                                        | optional              | the OpenAI key of the "yaks.app operator" project, which allows every model; with it the Operator may run on OpenAI (config.ts `operatorProviders`), and image generation keeps `OPENAI_API_KEY`; a platform key (above)                                                                                                                                                                                            | the Operator runs on the next choice: Sonnet with `ANTHROPIC_API_KEY`, GLM without                                                   |
| `OPENAI_MODELS_KEY`                                              | models                | OpenAI key of the "yaks.app models" project, for app text and vision, including Astra for photo conversations; $300 a month limit, not yet enforced; a platform key (above)                                                                                                                                                                                                                                         | those names are answered by Workers AI again                                                                                         |
| `AI_GATEWAY`                                                     | optional              | the gateway Workers AI calls go through; unset on purpose (T-34238)                                                                                                                                                                                                                                                                                                                                                 | nothing; Workers AI is reached through its binding                                                                                   |
| `MAIL_DEV`                                                       | local                 | `1`                                                                                                                                                                                                                                                                                                                                                                                                                 | never set on a deploy: each letter is printed on the log instead of sent                                                             |

**Vars and account resources** — `wrangler.toml` names them; the account must
already hold them (staging: the `[env.staging]` copies, `yak-*-staging` names).

| what                                                                                                                                          | where                                                                                                                                                                                                                                                                             | without it                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CF_ACCOUNT`, `APEX`, `WORKER_NAME`, `DISPATCH_NAMESPACE`, `VIEWS_DATASET`                                                                    | `[vars]`; must name the same resources as the bindings                                                                                                                                                                                                                            | REST calls (app uploads, analytics reads) aim at the wrong place                                                                                                         |
| `CF_ZONE`                                                                                                                                     | `[vars]`, the zone id of `yaks.app` (staging: `yaks.fyi`)                                                                                                                                                                                                                         | custom domains refuse provisioning                                                                                                                                       |
| `STRIPE_PRICE`, `STRIPE_PRICE_YEAR`                                                                                                           | `[vars]`, the Plus plan's $12 monthly and $120 yearly price ids, which config.ts `payments` hands @yaks/stripe as `prices.plus.month` and `.year` (staging: the sandbox prices the probes buy)                                                                                    | checkout has nothing to sell, or the Plus plan is not offered by the year                                                                                                |
| `STRIPE_PRICE_KEPT`                                                                                                                           | `[vars]`, a list of the Plus plan's price ids no longer sold that existing subscriptions stay on (the $9 monthly), which config.ts `payments` hands @yaks/stripe as `kept.plus`                                                                                                   | those subscriptions read as the Plus plan only while it is the first plan listed                                                                                         |
| `TRIALS`                                                                                                                                      | `[vars]`, the ISO time yaks.app began giving trials of the Plus plan (trial.ts, D-476)                                                                                                                                                                                            | the trial sweep does nothing, and every space keeps the terms it had                                                                                                     |
| `BACKUP_ERASURES`                                                                                                                             | `1` records each permanent erasure for a restored backup to leave out (@yaks/directory/erasure-outbox)                                                                                                                                                                            | no erasure is recorded, and erasing works as it does without backups                                                                                                     |
| `BACKUP`                                                                                                                                      | `1` makes the nightly backup (backup.ts). It needs the four below, `BACKUP_ERASURES`, a recovery key on the `yak` space, and `STORE_BACKUP`                                                                                                                                       | nothing is copied                                                                                                                                                        |
| `STORE_BACKUP`                                                                                                                                | `on` lets each store and Operator object answer a copy, set on every Worker that hosts them (@yaks/directory/object-backup)                                                                                                                                                       | an object refuses to be copied                                                                                                                                           |
| `BACKUP_TO`                                                                                                                                   | the destination as JSON (@yaks/backup/s3 `S3`); its key is the `platform` app's `backblaze-b2` connection bound as `BACKUP_B2`                                                                                                                                                    | the night fails to begin                                                                                                                                                 |
| `BACKUP_STATE`                                                                                                                                | a private R2 bucket for the night's progress, which the backup never copies                                                                                                                                                                                                       | the night fails to begin                                                                                                                                                 |
| `RESTORE`, `RESTORE_KEY`                                                                                                                      | Unset in production. `RESTORE=on` holds a restored platform: it serves nothing, runs nothing and answers only the restore command, to the holder of the secret `RESTORE_KEY` ([the runbook](../../docs/yaks-disaster-restore.md)).                                                |                                                                                                                                                                          |
| `BACKUP_WITNESS`                                                                                                                              | `{"repository":"yak-sh/backup-witness","branch":"main"}` as JSON. Its key is the `platform` app’s `backup-github` connection bound as `BACKUP_GITHUB`. See [Witness recovery](#backup-witness-recovery).                                                                          | the night fails to begin, and a recorded erasure stays unsent                                                                                                            |
| `STRIPE_PRICE_PRO`, `STRIPE_PRICE_PRO_YEAR`                                                                                                   | `[vars]`, the Pro plan's $49 monthly and $490 yearly price ids, which config.ts `payments` hands @yaks/stripe as `prices.pro.month` and `.year`                                                                                                                                   | the Pro plan is not offered, and checkout refuses it                                                                                                                     |
| `STRIPE_PRICE_PAST`, `STRIPE_PRICE_PAST_YEAR`, `STRIPE_METER`                                                                                 | `[vars]`, the metered price use past a plan is billed at, by plans paid monthly and yearly (the same monthly price for both is fine), and the event name of the Billing Meter it is metered by; config.ts `payments` hands @yaks/stripe them as `past.month`, `.year` and `meter` | use past a plan cannot be billed on the invoice                                                                                                                          |
| R2 bucket `yak-blobs`                                                                                                                         | `wrangler r2 bucket create <name>` once                                                                                                                                                                                                                                           | no app files                                                                                                                                                             |
| No expiry or multipart-abort lifecycle rules on people's uploads                                                                              | Remove the default multipart abort rule and any `.uploads/` expiry rule with `wrangler r2 bucket lifecycle remove <name> --name <rule>`; verify with `lifecycle list <name>`                                                                                                      | accepted upload parts and their recovery receipts stay until completed or a person purges them                                                                           |
| One lifecycle rule on each blob bucket: `workbench-abandoned-uploads`, prefix `workbench/`, aborting incomplete multipart uploads after 1 day | `wrangler r2 bucket lifecycle add <name> workbench-abandoned-uploads workbench/ --abort-multipart-days 1`; nothing else in the bucket matches it                                                                                                                                  | a workbench snapshot cut off mid-upload (its object reset by a deploy or a CPU limit) keeps its parts, billed as storage, forever: 285 GB from one loop, Nov 20–21, 2026 |
| A lifecycle rule on each blob bucket: `trash-retention`, prefix `.trash/`, deleting objects after 30 days                                     | `wrangler r2 bucket lifecycle add <name> trash-retention .trash/ --expire-days 30`; check that nothing else is kept under `.trash/` first                                                                                                                                         | what a cleanup moved to the trash stays, billed as storage, forever                                                                                                      |
| A lifecycle rule on each blob bucket: `browse-replies`, prefix `browse-replies/`, deleting objects after 1 day                                | `PUT /accounts/<id>/r2/buckets/<name>/lifecycle` with the bucket's other rules kept and this one added (a token with Workers R2 Storage Write)                                                                                                                                    | every browse visit's kept reply (browser.ts `keptKey`) stays, billed as storage, forever                                                                                 |
| Dispatch namespace `yak-apps`                                                                                                                 | Cloudflare for Platforms, created once (`wrangler dispatch-namespace create yak-apps`)                                                                                                                                                                                            | apps with a `worker.js` serve their files instead                                                                                                                        |
| KV `OAUTH_KV`                                                                                                                                 | `wrangler kv namespace create` once; paste the id into the binding                                                                                                                                                                                                                | the OAuth door has no store                                                                                                                                              |
| D1 `yak-vault` (staging `yak-vault-staging`)                                                                                                  | created once; its id is in the `VAULT` binding                                                                                                                                                                                                                                    | no connection's key can be saved                                                                                                                                         |
| Email Sending + Email Routing on the zone                                                                                                     | Cloudflare dashboard: onboard the zone, add its issued mail DNS, catch-all → this Worker                                                                                                                                                                                          | no outbound mail from apps, no inbound mail                                                                                                                              |
| DNS `AAAA @ → 100::`, `AAAA * → 100::`, proxied                                                                                               | Cloudflare DNS on the zone                                                                                                                                                                                                                                                        | the routes have nothing to attach to                                                                                                                                     |
| Custom domains fallback origin + `*/*` route                                                                                                  | Cloudflare for SaaS on the zone                                                                                                                                                                                                                                                   | a customer's own hostname never reaches the Worker                                                                                                                       |
| Workers Builds                                                                                                                                | dashboard settings table above                                                                                                                                                                                                                                                    | nothing deploys on push                                                                                                                                                  |
| Containers                                                                                                                                    | Workers Paid with Containers enabled; the deploy builds the image                                                                                                                                                                                                                 | the builder's sandbox tools say so and do not run                                                                                                                        |

**Stripe dashboard**, sandbox first, then live:

| step                           | where                                                                                                                                                                                                                                                                                                                                                                | without it                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Managed Payments               | Stripe is the merchant of record for the paid tier (@yaks/billing/plan-billing); enable it on the account                                                                                                                                                                                                                                                            | tax and invoicing fall to us                                     |
| Plus plan product              | Product catalog: $12 monthly and $120 yearly prices, tax-inclusive, `STRIPE_PRICE{,_YEAR}`; a price it replaces stays active, in `STRIPE_PRICE_KEPT`                                                                                                                                                                                                                 | checkout has nothing to sell                                     |
| Pro plan product               | Product catalog: $49 monthly and $490 yearly prices, `STRIPE_PRICE_PRO{,_YEAR}`                                                                                                                                                                                                                                                                                      | the Pro plan is not offered                                      |
| Use past the plan              | Billing → Meters: a meter summing `value` by `stripe_customer_id`, its event name `STRIPE_METER`; then a product with a monthly metered price on it at 1.25 cents a unit (@yaks/platform/plans `PAST_RATE`), `STRIPE_PRICE_PAST{,_YEAR}`. The account's API version is 2025-06-30.basil or later, which the flexible billing mode a yearly plan's metered line needs | use past a plan cannot be billed                                 |
| Customer portal configuration  | Settings → Billing → Customer portal, save a configuration once                                                                                                                                                                                                                                                                                                      | the portal door is refused by Stripe, and the refusal is filed   |
| Invoice payment methods        | Settings → Payment methods: turn on bank transfer (and ACH) for invoices                                                                                                                                                                                                                                                                                             | an invoiced plan is payable by card or check only                |
| Invoices sent to customers     | Settings → Billing → Subscriptions and emails: what an invoice unpaid past due does                                                                                                                                                                                                                                                                                  | a subscription past due stays in Stripe; its plan stops anyway   |
| Billing webhook, five events   | the billing section below                                                                                                                                                                                                                                                                                                                                            | plan changes never land                                          |
| Connect webhook, its v1 events | the Connect section below                                                                                                                                                                                                                                                                                                                                            | seller account changes, refunds, disputes and renewals go unseen |

## Staging (yaks.fyi)

Staging exists to test billing against Stripe's sandbox. `yak-staging` serves
`yaks.fyi` and `*.yaks.fyi` with its own stores, app workers, buckets, memories,
OAuth grants and analytics. Staging data is disposable. The same Workers Builds
run on `main` deploys production first, then staging; a staging failure marks
the build red and leaves production deployed. The individual doors are
`deno task deploy:yak-staging`, `deno task dev:yak-staging`, and
`deno task verify:yak --staging`.

Before the first deploy, run `bin/yak-staging-init` on the owner’s box, paste
its OAuth KV id into the staging `OAUTH_KV` binding, and set the listed secrets
through `workers/yak/wrangler.ts` with `--env staging`. Use fresh session
secrets, Stripe sandbox keys, and a sandbox price for `STRIPE_PRICE`. Set
`MAIL_SINK` to the owner’s email address as a **secret**: every outbound letter
goes there, with its intended recipients in the subject. Optional provider
secrets can stay unset. Credentials stay on the box.

Create these Stripe sandbox event destinations, each with its own signing
secret:

| events from                                  | destination                       | secret                          |
| -------------------------------------------- | --------------------------------- | ------------------------------- |
| Your account (the five billing events below) | `https://yaks.fyi/stripe/webhook` | `STRIPE_WEBHOOK_SECRET`         |
| Connected accounts (the v1 events below)     | `https://yaks.fyi/stripe/connect` | `STRIPE_CONNECT_WEBHOOK_SECRET` |

The zone needs proxied `AAAA @ → 100::` and `AAAA * → 100::` records. Onboard
`yaks.fyi` for Email Sending and Email Routing with Cloudflare’s issued mail DNS
records; route its catch-all to `yak-staging`. Until `yaks.fyi` is onboarded for
Email Sending, the `MAIL` binding refuses every letter from a space’s address
there with `E_SENDER_DOMAIN_NOT_CONFIGURED`; sign-in codes still arrive, because
they leave from `bot.yak.sh`. The API onboards it with
`POST /zones/<CF_ZONE>/email/sending/subdomains` and `{"name": "yaks.fyi"}`,
which adds the issued DNS records itself. That call needs a token with Email
Sending Write on the account and DNS Write on the zone. Custom domains attach
through the `origin.saas.yaks.fyi` fallback origin and the `*/*` route on that
zone with staging's `CF_HOSTNAMES_TOKEN`: the account token
`yak-staging hostnames`, SSL and Certificates Edit on `yaks.fyi` alone, kept in
1Password under the same title. Observability is on; staging has no tail
consumer.

### Staging admin requests

Test admin billing changes through the in-memory kernel with a fixture admin,
fixture spaces and controlled payment responses. For staging operations,
`https://yaks.fyi` serves the admin HTTP API with staging credentials. The box's
local tasks MCP and `yak admin` CLI expose the matching commands.

| Operation                                | Staging read                     | Local tasks MCP | Local CLI                  |
| ---------------------------------------- | -------------------------------- | --------------- | -------------------------- |
| Free-space allowance                     | `GET /api/spaces?person=<email>` | `admin_spaces`  | `yak admin spaces <email>` |
| Comped plan                              | `GET /api/comp?space=<slug>`     | `admin_comp`    | `yak admin comp <slug>`    |
| Plan and its period                      | `GET /api/plan?space=<slug>`     | `admin_plan`    | `yak admin plan <slug>`    |
| Selling on the platform's Stripe account | `GET /api/house?space=<slug>`    | `admin_house`   | `yak admin house <slug>`   |

For an authorized staging change, send a form-encoded `POST` to the same path
with the same selector, the staging session cookie, and
`Origin: https://yaks.fyi`. Send `spaces` for an allowance, `tier` and `reason`
for a comp, `tier`, `from` and `until` to give a plan or `paid` (dollars) and
`method` to record a payment for one, or `house=true` or `house=false` for the
selling account. Use the connector's `tools/list` to discover tools for app and
space operations such as `space_sell`.

## Migration passes: expand, then contract

A yaks.app version that adds a column or index never removes or re-indexes what
old code depends on in the same version. A version that starts depending on a
new shape ships after the version that created it. A new unique index is built
over existing rows whenever they fit it. Where rows share its key, the wake
leaves it unbuilt, reports it, and the store serves without the constraint until
a pass prepares those rows; a draft's deploy that declares it is refused with
the same reason.

- Creating an index before its column existed broke directory boot.
- Rollback boot failed on an old vocabulary index the migrated rows violated.

`packages/admin/migration-boundaries.ts` lists every stored-shape pass in
`BOUNDARIES`, in marker order; a pass that writes only columns the build before
it already reads is not one. A pass deleted once it has run everywhere keeps its
name in the list, because the code after it still reads the shape it made. A
refused pass is not a boundary either: its transaction rolls back, the data did
not move, and its marker stays unchanged. `yak admin deploys` still treats a
version carrying that pass as a potential boundary, because another Store may
have completed it.

Rows move with the store mover (`@yaks/store/mover`), never inside boot.
`@yaks/admin/store-rules` lists the rules the hosted store loads. A Store moves
from its alarm once it serves, one transaction of fifty rows at a time, yielding
between them; a batch that fails unwinds and is reported, and the store keeps
serving the shape it holds until its next incarnation tries again. A rule is
data, the rows still in the old shape and the patch that moves one, and lands
rehearsal-only: `yak admin move --rehearse` moves every rule's rows in every
store inside a transaction the store rolls back, up to twenty batches, and says
what each found and moved, any failure, and how long each store took to answer.
A store rehearses one rule a request, so its callers are answered between them,
and `--rule <name>` rehearses that rule alone. A clean rule goes `live: 'apps'`,
then `'all'`, the directory last, and its mark joins `BOUNDARIES` in that
release. `yak admin move` wakes the dormant stores a few a minute and says where
each rule stands in each.

One pass moves slots rather than rows, so it is no rule and has no rehearsal:
each release's vocabulary and tool list, kept once by its hash
(@yaks/store/store-schema `share`), fifty a transaction from the same alarm.
`yak admin move` lists it as `release-texts/1`.

A rule whose move no patch can say gives `work` instead, the whole of a batch.
`journalRule` is one: it rebuilds the directory's recorded values as versions,
and its last batch composes the store with versions in the same transaction. Its
rehearsal goes on from page to page, each rolled back.

`valuesRule` is another, and is only rehearsed. It removes the recorded values
`journalRule` left in the directory's `journal_field` where a version says the
same, and lists what it met by component and reason, never a value. In any other
store it counts the table's rows and removes none.

A rule can declare retired source properties for its migration reads. Those
properties remain private to the mover and contract after the final batch; the
serving vocabulary keeps one shape. A retired component a store holds no table
for is unspoken there, so the rule is done with nothing to move. The directory
and the git store, which speak only the platform's words, keep a retired
component's table while it holds rows, and a retired property's column while a
row holds a value there, for a rule to move or delete them, and drop each at the
first schema pass that finds it empty (@yaks/sqlite `follow`,
@yaks/store/store-schema `passed`). An app's store keeps both, since an app's
words can shrink and grow back; only its explicit contract drops them. A core
rule skips components owned by an app's own declaration.

A rule can also forward records to the durable tracker queue. The mover prepares
a bounded source snapshot, waits for every queue acknowledgement, then commits
guarded source patches and its cursor together. A failed send keeps the source
rows; retrying uses the same occurrence ids. Rehearsal rolls back source patches
and sends no queue records.

An app's declared lens also supplies its mover rule. Its expanded vocabulary
holds source columns only while they hold values. The final batch drops empty
translated app properties and columns in the same transaction as its stamp;
rehearsal rolls those schema changes back too. The store retains its newest
vocabulary and immutable lens history when app code rolls back. A kept page's
deploy selects its `$speaks` for writes, dry runs, streamed imports, reads,
subscriptions and vocabulary declarations, including composed app/home access.
Core platform columns remain owned by the platform's vocabulary.

## Drafts

An app holds a draft per writer (D-414, D-453): an
`app_draft{app, base, by,
via, at, previewed}` row in the directory, its edits
the `written` rows naming it (written.ts). A write lands in the draft its call
names, else the one its connector session opened (`via`, the session's
instrument), else a new one; a person's own edits in the browser share one
(`via` none). `draft: 'new'` opens another, so one conversation can hold
several. A release takes one draft (`releasing`) and deletes its row; a discard
deletes it unreleased. The draft an app held before drafts were rows,
`app.draft`, reads as an `app_draft` with no author (`withLegacy`) until a write
or a release writes its row.

## Draft previews

`app_preview` gives a draft's link, `/<app>/~<code>/` (preview.ts): each draft
has its own, on a Store of its own (`preview/<draft>`), so drafts preview side
by side on separate test data. The code is twelve random letters and digits
naming a directory
`preview_link{code, app, space, person, draft, version, screen}` row: it opens
with no sign-in, as its person, until the row is deleted: by `app_preview` with
`revoke: true`, or with its draft when that is discarded. A link naming a
`version` instead of a draft serves that release of the app as it shipped, built
the way a draft's state is, over the live rows and read-only: what a version's
page (`/<space>/versions/<app>/<n>`, where the Dashboard's Recent work leads)
hands its person. Once a release takes the draft its link serves what was
released. Each request serves the draft's newest `written` rows over the release
as a release of their own, built the first time the link serves that state: what
changed is compiled, and the worker, the link's own Store's vocabulary and seed
rows are set up again only when a write changed them. From the first time its
link is asked for (`app_draft.previewed`), each write to the draft, and its
release, is told to the link's pages over that Store's socket (`{"draft":…}`),
and the shared release runtime applies stylesheets and markup in place. Each
write by a person also starts building the state it left, apart from the write,
so the `app_preview` after it finds the compile done or under way instead of
waiting on it; a compile is charged to the space as any preview's is. Browser
screenshots are `yak-browser`'s, the sibling behind the `BROWSER` service
binding, which holds Cloudflare's browser in production and staging; no Browser
Run REST token or local browser is needed. Browser time spends the account's
existing budget at $0.09/hour, including failed captures. See
[Cloudflare Browser Run](https://developers.cloudflare.com/browser-run/).

The connector's image content accompanies structured console messages,
JavaScript errors, HTTP status, viewport and estimated browser cost. The
vendored axe-core checker reports WCAG 2.1 A and AA problems per element and
elements requiring manual review; findings never refuse a release. The build
workflow and limits are in
[Files and Uploads](../../plugins/yaks-app/public/docs/files.md).

## App bindings

Apps may request D1, R2 and Vectorize resources in `wrangler.jsonc` or
`wrangler.json`. `CF_WORKERS_TOKEN` needs these account permissions: **Workers
Scripts · Edit; D1 · Edit; Workers R2 Storage · Edit; Vectorize · Edit;
Connectivity Directory · Bind**, the last for the gateway of a space's tunnel to
a machine (tunnel.ts), which is the only script bound to its VPC Service. The
token stays a Worker secret. Resources follow the app's immutable store handle
through renames; config removal unbinds them and permanent app erasure deletes
them. Trash keeps them for restoration until then: 30 days after the app was
deleted, or sooner if an owner confirms it.

Vectorize creation takes `dimensions` and `metric`, or `preset`, on its binding
entry; these extend Wrangler's binding configuration because a new index needs
an explicit shape.

For Durable Objects, the app's stable script owns the classes and their data. A
deployment updates that script first with the class code and any migrations
after its current tag. The release script binds to those classes in the same
dispatch namespace. Selecting an older release keeps the current Durable
Objects. Uploading a migration history that omits the deployed tag fails.

Before an app receives a new R2 binding, provisioning removes the bucket’s
default incomplete multipart abort rule. Uploads and their parts have no
automatic expiry. A lost configuration response retains the resource intent;
retrying configures the same owned bucket before publishing its binding.

R2 erasure lists and deletes objects before deleting the bucket. An object key
with a `.` or `..` path segment cannot be addressed by the REST delete route:
the URL parser normalizes it. That erasure retains its directory record and
reports the bucket to empty in the R2 dashboard before retrying.

## Form submissions

The form door is @yaks/forms/routes `door`, answered in the app's store; the
edge (@yaks/serving/app-forms) says who is asking and sends a browser's native
post back to its page (`native`).

`POST ./api/form/<form>` takes JSON `{answers: {<question eid>: <value>}}`. The
form can be addressed by eid or `alias{name}`. The door writes a completed
registration as the app, matches the directory, and answers an empty 204. It
refuses missing required answers and closed or full forms without writing
anything. Submitting grants no read access; the app’s existing access policy
still applies.

`GET ./api/form/<form>` shows the form, so a page in any app can draw one kept
in another, private one. It answers anyone, as POST does, from the app's own
store: a stranger served a published app's sample (@yaks/visits/visits) still
meets the app's forms. It answers `cache-control: no-store`, with the form's own
rows and nothing else in the store:

```json
{
  "entity": { "eid": "<form>" },
  "doc": { "title": "Tea", "body": "Bring a cup." },
  "form": {
    "opens": "…", "closes": "…", "capacity": 20, "thanks": "…", "closed": "…"
  },
  "open": true,
  "questions": [{ "entity": { "eid": "<question>" }, "question": { … } }]
}
```

A caller signed in as one of the app's own people (recognized.ts, by
@yaks/people `whose`: a row wearing the number they signed in with, or a person
whose address lists theirs) is also answered `answers`, the values their row
holds for each question whose `fills` names it, and their submission is written
with `registration.person` naming that row and `registration.submitter` naming
them. Nobody else is answered any.

A completed sign-up whose form says `shares{question, is}`, and whose answer to
that question is `is`, also writes `shared{form, registration, answers, at}`
with its answers to the questions marked `question.shared` (@yaks/forms
rules.ts). The app's viewers read it; the registration stays with its editors.

`doc` and `form` carry only the properties shown, those the form has, never
`form.notify`. `open` is @yaks/forms `open` now, over the count of accepted
registrations. The answer is a @yaks/forms `Form` (`form` and `questions`), so
`next` and `missing` take it as it comes. A missing form answers 404.

`<app>/form/<alias>` resolves the alias to a form and serves the app’s ordinary
page at that path. The app supplies its page and form rendering. A completed
registration owes `form_post`: durable email to `form.notify` recipients and a
confirmation to the submitted email, or the matched person’s directory email.
These letters use the app’s existing mail sender and allowance.

## Analytics

`CF_ANALYTICS_TOKEN` reads both usage metrics and page visits. It needs
**Account · Account Analytics · Read** for the account in `CF_ACCOUNT`. The
existing usage token serves both APIs; no separate Visits secret is needed.

To configure a new deployment, create that scoped token in Cloudflare's **API
Tokens** settings, then from `workers/yak`:

```sh
npx wrangler secret put CF_ANALYTICS_TOKEN
```

Page views are collected through the `VIEWS` binding independently of this
reader. Without the token, Visits and `app_stats` report that counts are off.

## What a million views cost

A visit is never refused to keep a bill down: a published app takes all the
traffic it gets, and what reaches the owner is a letter (below). Prices are
Cloudflare's published Workers Paid rates (Workers, Durable Objects, R2 and
Analytics Engine pricing pages, read 2026-11-02); CPU figures are this account's
own, from `workersInvocationsAdaptive`.

| What one request uses                    | Price                       | Per million requests |
| ---------------------------------------- | --------------------------- | -------------------- |
| a yak-front request                      | $0.30 per million           | $0.30                |
| a Site cache hit behind it               | $0.30 per million, or none  | $0 to $0.30          |
| yak-front CPU, about 1 ms on average     | $0.02 per million CPU ms    | $0.02                |
| a page's view point (`VIEWS`, html only) | $0.25 per million, unbilled | $0.25 (pages only)   |
| a use receipt (`USES`)                   | once per app, isolate, hour | about $0             |
| R2 class B read, on a cache miss only    | $0.36 per million           | about $0             |

So a page or file yak-front answers from Site's cache costs **$0.32 to $0.62 per
million**, and a page view adds $0.25 for its view point once Cloudflare
starts billing Analytics Engine (it says it does not yet). A million views of a
page that loads four files from the cache cost **$1.60 to $3.10**, plus $0.25.
Which Site row applies is not confirmed: the Workers pricing page says a
response from a Worker's cache is billed as a request, and also that a call
through a service binding adds no request fee; a hit through `SITE` is both.

A request yak-front hands to the kernel (anything `spaceDoor` claims, such as
`/<app>/api/assets/…`) costs about **$1 per million**: the front request, the
kernel's CPU (13 ms on average, 5.5 ms median, Oct 28 to Nov 2: $0.26), a
directory and a store Durable Object request ($0.30), and their duration (a
guess, about $0.10).

The plan includes, each month and for the whole account: 10 million Workers
requests, 30 million CPU ms, 1 million Durable Object requests, 400,000 GB-s, 25
billion rows read, 50 million rows written ($1 a million after, a thousand times
a row read), 10 million Analytics Engine points and 10 million R2 class B reads.
October used 2.7 million requests and 21 million CPU ms. The busiest day so far,
the Hacker News share of one space's math page on Oct 15 (before yak-front), was
748,000 kernel requests, 5 million CPU ms, 1.43 million Durable Object requests,
24,700 GB-s and 1.1 million rows written: about $2 at overage rates even if none
of it had been included.

**The alert.** Every hour the meter's sweep (@yaks/billing/usage, usage-alert)
reads the account's Durable Object requests, rows read and written and duration,
and every Worker's requests and CPU, and mails `hello@bot.yak.sh`
(@yaks/mail/platform-letter `INTERNAL`, filed on the yaks.app project's board)
when one passes 80% and again 100% of what the plan includes, or when a settled
hour's rate projects $25 a day or more at overage prices. The rate reads a
separate, complete hour ending at least ten minutes before the sweep, names that
interval in the letter, and counts incoming WebSocket messages at 20:1. Monthly
totals determine allowance warnings, never the rate: revisions to older
analytics are not current spending. Cloudflare's own Billing Budget Alerts
(dashboard, Notifications) mail too, when the month's usage charges reach $0.01,
$20 and $50; Cloudflare offers no spending cap to set beside them.

**The ceiling.** So the cap is kept where statements run. Every object's driver
counts its statements against a minute and an hour of rows (@yaks/durable-object
`bounded`, `WINDOWS`: 50 million read or 100,000 written in a minute, 200
million or 500,000 in an hour), and every object but the directory stops when it
passes one (defects-runtime.ts `instrument`), until the window ends. At these
prices an object costs at most about $0.20 of reads and $0.50 of writes an hour
while stopped, plus the statement that passed it.

An app's store is the exception: its rows are its space's to pay for, so past a
window it goes on, and what it spends past the windows is bought from the
space's one budget at Cloudflare's prices (@yaks/billing/rows-bought,
@yaks/platform `rowDollars`, kept under the source `storage`), a step of 100,000
written or 50 million read rows at a time. A person importing their own rows is
never stopped by a count; only a space whose budget is spent stops its store,
until the window ends, with the budget's own refusal as its message. Passing a
window that is paid for files no bug. What a stopped object answers:

- A Store's read (`/query`, `/call`, a socket's watch) is 429 with `retry-after`
  in seconds and `{error: 'Stopped', message, retry: {after}}`; the kernel
  relays both (apps.ts `waited`, kernel.ts), and a page's watch is declared
  again after the wait (client.js).
- A Store's write (`/apply`) is kept in its write log as `pending` and answered
  202 `Pending` with `retry-after` (@yaks/store/write-doors), which the kernel's
  `/api/apply` passes on (meta.ts `written`); a write the window stopped as it
  applied, or as the alarm replayed it, waits the same way, its try uncounted
  (@yaks/api/log). The alarm, armed for the window's end, replays them in order.
  A page's outbox sends again no sooner than `retry-after` (@yaks/sync
  `outbox`). Past its written rows only, a store still reads.
- Its alarm and `tick` do nothing but come back when the window ends; replays,
  wakes, effects, moves and planner statistics wait and are marked neither
  failed nor stuck. An effect stopped mid-run is due again after the wait as the
  same attempt, and one that ended while stopped is not run again: the pool
  writes down how it ended inside the ceiling's `free` (@yaks/effects
  `PoolOpts.free`), so an eviction can't lose the word.
- A Builder answers each door 429 the same way; its alarm comes back then.
- The directory is told of a runaway and never stopped: every door reads it, so
  stopping it would stop the platform. A relocation counts its rows, is never
  stopped half way, and leaves neither end stopped (relocate.ts `freely`).

## A reviewer's sign-in link and password

An app directory's reviewer gets a link or a password, never a mailbox: OpenAI's
submission asks for sign-in that works "without MFA approval, email or SMS
codes, magic links, or private-network access" (T-6162), and Anthropic asks for
a fully populated test account (T-34351). A standing link signs its holder in
until it expires and is worth a session and nothing more. Its password is the
same credential typed: on the sign-in page the reviewer enters the account's
address, presses Continue, and types the twenty digits into the code box in
place of a code (the letter the address is sent can be ignored). Revoking the
link ends its password. Both are minted by the account they sign in, with
`yak admin` (@yaks/identity/link, identity.ts `/login/link`):

| act    | command                                                                                                |
| ------ | ------------------------------------------------------------------------------------------------------ |
| mint   | `yak auth yaks.app --as=chatgpt-reviewer@bot.yak.sh && yak admin link --days=90 --as=chatgpt-reviewer` |
| revoke | `yak admin link --revoke=<id> --as=chatgpt-reviewer`                                                   |

`yak auth yaks.app --as=<name>@bot.yak.sh` mints the account and signs it in,
leaving the box's current account as it was; `--as` names it on each command
after. `yak admin link` prints the URL, its password, the id that revokes both,
and when they die (30 days by asking for nothing, a year at most). Build the
account out — an app or two — before handing the link over, since a reviewer is
asked to walk a working account. Add its name to `PROTECTED`
(@yaks/platform/names) first: the sweep and `yak admin erase` keep what's named
there however long it sits idle, and a `space_delete` of it asks by letter.

## Support contract invoicing

Give `STRIPE_INVOICE_KEY`, a dedicated restricted key from the same Stripe
account and mode as `STRIPE_KEY`, as a connection of the `yak` space
("yaks.app's own keys" above). Give it Write for Products and Invoices,
including invoice items. The existing key still creates and updates the space's
subscription and handles its webhooks. Use a test-mode invoice key on staging.

Set the terms on the platform admin's space page or with
`yak admin support-contract <space> set`. A contract names a provider by their
yaks.app account. The provider gets requests as asks in their Operator's
Updates. Use `--billing platform` for yaks.app's invoicing or `--billing terms`
to record terms for a provider who handles billing.

The first platform-billed setup for a space without a subscription opens a
yearly Pro plan and its support item together. On an existing yearly invoiced
plan, use the plan's renewal date. Stripe carries the first prorated support
charge on the next plan invoice. The onboarding invoice is separate. Both kinds
of invoice offer card and ACH. Record paper checks in the Stripe Dashboard after
receipt.

## STRIPE_WEBHOOK_SECRET — the billing door's events

@yaks/billing/plan-billing is the platform's own plan: Stripe sells to us, and
tells us at `POST /stripe/webhook`. @yaks/stripe serves that door (its `webhook`
door, lent through config.ts `payments`, which names this secret beside the key
and price ids above, and served by @yaks/selling/payment-doors): it verifies
each event and reads six v1 events and nothing else, and passes the house's
sales, refunds and disputes to sell.ts (below). Use past a plan is a metered
line on the plan's own subscription (@yaks/billing/plan-billing `setCap`), told
to Stripe hourly as Billing Meter events (@yaks/billing/plan-billing `bill`), so
it needs no event of its own. The dashboard steps are the Connect ones below
with these differences:

| step | where                                                                                                                                                                                                                                                                                                                                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3    | **Events from**: **Your account**                                                                                                                                                                                                                                                                                                                                                        |
| 4    | Select these twelve v1 events, and only these: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, and for the house's sales `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `refund.created`, `refund.updated`, `refund.failed` |
| 6    | Endpoint URL: `https://yaks.app/stripe/webhook`                                                                                                                                                                                                                                                                                                                                          |
| 8    | `npx wrangler secret put STRIPE_WEBHOOK_SECRET`                                                                                                                                                                                                                                                                                                                                          |

## A plan paid by invoice

An organization that pays by check or bank transfer asks for the yearly Pro plan
by invoice from the plan card on its Billing page (@yaks/billing/plan-billing
`invoice`). Stripe emails each invoice to the address given, due 60 days after
it is sent; the first goes out within the hour, and each renewal's the day the
year turns. The plan starts when the first invoice is paid, not when it is asked
for. A renewal's plan holds while its invoice is not yet due, and stops once it
is past due, whatever the Dashboard's setting for unpaid invoices (@yaks/stripe
`statusOf`). These subscriptions are made outside Checkout, so Managed Payments
does not cover them: the account is the seller, and Managed Payments collects no
tax on them.

- A bank transfer is reconciled by Stripe on its own.
- A check is recorded by hand when it arrives: Dashboard → Invoices, open the
  invoice, then **Mark as paid**. That posts `invoice.paid` to the billing door
  like any payment.

An organization that pays a paper invoice of ours instead, with no Stripe
invoice at all, is given its plan for the period by a platform owner (plan.ts,
@yaks/billing/plan-given):

```sh
yak admin plan pemwicktownship pro 2026-12-21 2027-12-21
```

That writes `plan{tier, per, from, until, method: invoice}` with no
subscription. The plan starts at once, holds while the invoice is unpaid, and
reads as the free plan once `until` has passed (@yaks/platform/plans
`planTier`); nothing is stored when it ends. Giving the next period is the
renewal. `yak admin plan <space>` reads the tier, the period and the method.

## A bought domain moved to another registrar

An owner who wants a domain they bought here at another registrar writes to
hello@yaks.app. Cloudflare's
[API reference](https://developers.cloudflare.com/api/resources/registrar/)
lists no call that unlocks a domain or gives its authorization code, and its
[update call](https://developers.cloudflare.com/api/resources/registrar/subresources/registrations/methods/edit/)
changes `auto_renew` only. Someone who can sign in to the platform's Cloudflare
account does those steps in its dashboard, as
[Cloudflare describes them](https://developers.cloudflare.com/registrar/account-options/transfer-out-from-cloudflare/).

1. Find the order, with the domain they named:

   ```sh
   yak admin query yak/platform '.domain_order.name=example.com&!domain_refused&?domain_registered&?domain_unplaced' --as admin@bot.yak.sh
   ```

   Keep its `entity.eid`. `domain_order.space` is the space that holds it. An
   order with `domain_unplaced{person, at}` outlived its space and is kept for
   that person.
2. Read the addresses the domain may be released to, with the space's eid, or
   with the person's for an order that has `domain_unplaced`:

   ```sh
   yak admin query yak/platform '.member.space=<space>&.member.role=owner .fields=member.person.email.address' --as admin@bot.yak.sh
   yak admin query yak/platform '.entity.eid=<person>&.email' --as admin@bot.yak.sh
   ```

   Write only to one of these addresses, whatever address the request came from,
   and wait for a yes from there: whoever has the code can take the domain.
3. Check `domain_registered.at`. A domain cannot move within 60 days of being
   registered or transferred, or of a change to its registrant's details. If it
   is too soon, tell the owner the first day it can.
4. Ask the owner where its DNS will be. Moving the registration does not copy
   DNS records, and Cloudflare's page does not say what becomes of the zone.
   - To keep using it with yaks.app, they leave the nameservers as they are, and
     ask their Operator for `domain_connect` with the domain now. It has to be
     done before step 8, and takes a paid plan.
   - To use other DNS, they set up every record there first, mail included, and
     change the nameservers at the new registrar once the domain has moved: a
     domain registered at Cloudflare
     [has to use Cloudflare's](https://developers.cloudflare.com/registrar/faq/).
     If DNSSEC is on for the domain, turn it off in the dashboard before step 5.
5. In the Cloudflare dashboard, open **Manage Domains**, choose **Manage**
   beside the domain, then **Configuration**, **Unlock** and **Confirm and
   Unlock**. Copy the authorization code. **Regenerate** gives a new one if it
   is lost.
6. Send the owner the code. They enter it at the new registrar, which may call
   it an EPP code, and pay that registrar for the transfer.
7. When the request reaches Cloudflare, approve it in the dashboard. Left alone,
   it is approved on the fifth day. If the owner changes their mind, reject it,
   which locks the domain again.
8. Once the domain has left Manage Domains, delete its order the same day.
   Otherwise its renewal is still reconciled daily, fails, and the owner is told
   so. Rehearse with `--check`, then run it without:

   ```sh
   yak admin apply yak/platform '[{"entity": {"eid": "<order>"}, "$delete": true}]' --check --as admin@bot.yak.sh
   ```

   For an order that had `domain_unplaced`, delete its hostname rows in the same
   call, so that the name can be attached again. This lists them:

   ```sh
   yak admin query yak/platform '.hostname.name~=example.com&?trashed' --as admin@bot.yak.sh
   ```

   Take only the domain itself and names ending in `.example.com`.
9. Tell the owner it is done, and that the new registrar renews it from now on.

## STRIPE_CONNECT_WEBHOOK_SECRET — the selling door's own secret

Selling (sell.ts) is a **second** Stripe relationship, not an extension of the
first. @yaks/billing/plan-billing is the platform's own plan, where Stripe sells
to us; this is Connect, where a space's own Stripe account sells to its
customers and we take a fee on the way past. Stripe delivers
**connected-account** events to their own endpoint with their own signing
secret, so there are two `whsec_…` and neither verifies the other's events.

The platform API key is the **same** one — a direct charge is our key acting on
the merchant's account through a `Stripe-Account` header. For app subscriptions,
the key needs connected-account read access to Subscriptions and Invoices, and
write access to Customer Portal.

A seller who already has a Stripe account connects it through Connect's OAuth
for Standard accounts (sell.ts `linking`), which needs, sandbox first, then
live:

1. Dashboard → Settings → Connect → Onboarding options → OAuth: turn on
   onboarding accounts with OAuth, and add the redirect URI
   `https://yaks.app/selling/callback` (staging:
   `https://yaks.fyi/selling/callback`).
2. Copy the `client_id` (`ca_…`) into `STRIPE_CLIENT_ID` in wrangler.toml's
   `[vars]` (staging: `[env.staging.vars]`).
3. Give the restricted `STRIPE_KEY` the **Connect OAuth** resource's Write
   permission, which trading the code for the account's id needs.

@yaks/stripe serves that door too (its `connect` door, the secret named in
config.ts `payments`). Until the secret is set, `POST /stripe/connect` answers
503 in one sentence and everything else still works: a space connects, a
checkout session is created, a buyer pays. What is missing is only what the
events would have told us.

The dashboard steps, in full. In the **sandbox** first, then again in live:

| step | where                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | dashboard.stripe.com → check the account switcher is on the sandbox → **Workbench** → **Webhooks**                                                                                                                                                                                                                                                                                                                                                                               |
| 2    | **Create an event destination**                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 3    | **Events from**: **Connected accounts** — not "Your account". This is the whole point of the second endpoint                                                                                                                                                                                                                                                                                                                                                                     |
| 4    | Select these sixteen v1 events: `account.updated`, `account.application.deauthorized`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `refund.created`, `refund.updated`, `refund.failed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` |
| 5    | **Continue** → destination type **Webhook endpoint** → **Continue**                                                                                                                                                                                                                                                                                                                                                                                                              |
| 6    | Endpoint URL: `https://yaks.app/stripe/connect`                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 7    | On the settings page, **Reveal secret** and copy the `whsec_…` value                                                                                                                                                                                                                                                                                                                                                                                                             |

Then, from `workers/yak`:

```sh
npx wrangler secret put STRIPE_CONNECT_WEBHOOK_SECRET   # paste the whsec_
```

**The house.** On the box, `yak admin house <space> on` marks a space to sell on
the platform's own account (sell.ts `houses`). For staging, use the
[staging admin request](#staging-admin-requests). The platform is the merchant,
its fee credit pays Stripe's fees, and it takes no fee. Its events arrive at
`POST /stripe/webhook`, naming no account, and sell.ts finds the space by the
`space` tag and believes it only for a space marked as the house.

**v1 events, not v2.** There is a v2 Accounts API with thin `v2.core.account.*`
events; this platform speaks v1 throughout (Jeff, 2026-09-06: "v1"), so the
names above are the ones the handler reads. Ticking a v2 event name is a webhook
that delivers and does nothing.

**No account-created event.** We create the account ourselves and write its id
down in the same breath (sell.ts `connect`), or are handed one a seller
connected (sell.ts `callback`), so there is nothing to be told.

### Test donations alongside live payments

Give `STRIPE_SANDBOX_KEY`, a dedicated restricted sandbox key with Checkout
Sessions and Customer Portal write permissions, and PaymentIntents and Shipping
Rates read permissions, on connected accounts, as a connection of the `yak`
space ("yaks.app's own keys" above). Set `STRIPE_SANDBOX_ACCOUNT` to a connected
sandbox account with card payments and US bank debits enabled. In the same
Stripe sandbox, create a Connected accounts webhook at
`https://yaks.app/stripe/connect-test` for `checkout.session.completed`,
`checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed` and `invoice.paid`. Keep its signing
secret in `STRIPE_SANDBOX_WEBHOOK_SECRET`.

A test fund uses this account for Checkout and its receipt's cancel link.
Selling shows test totals separately and excludes them from live year-end
statements. A live fund uses the space's connected account or an account shared
with it for donations.

In-page payments use the publishable key from the same Stripe account and mode
as the server key. Set `STRIPE_PUBLISHABLE_KEY` for the main provider and
`STRIPE_SANDBOX_PUBLISHABLE_KEY`, also a connection of the `yak` space, for the
separate sandbox. The platform registers payment domains on the seller's Stripe
account when the account becomes ready and when the seller shares it for
donations. Checkout also registers its current domain to cover domains added
later. Set `STRIPE_WALLET_KEY` or `STRIPE_SANDBOX_WALLET_KEY` to a restricted
key with Payment Method Domains write access on connected accounts.

## Verifying a deploy

```sh
deno task verify:yak
```

`bin/verify-deploy.ts`: the seven public doors, the connector's one anonymous
tool, and three minutes of `wrangler tail` with zero 5xx — what was done by hand
after the last two deploys (T-33808, T-34085).

It is **not** wired into CI, on purpose. Builds runs the build command _before_
the deploy, so there is nothing to verify at that point; and the gate reads no
Cloudflare credential, so `wrangler tail`, the half that catches a 5xx, cannot
run there. A gate-side check would also race the Builds deploy and verify
whichever version happened to be live, which is a green that means nothing. So
it stays one command, run after a Builds deploy goes green. `--tail 0` skips the
tail and needs no credential at all. The box's deploy catch-up asks for the home
page alone once main's head goes live, and reports it not answering.

## Gallery demo copies

A private gallery app owned by the platform staff gets a copy in `yourname`,
installed from its published version, kept private and published. Each stranger
there reads the copy's sample, made from its seed, and their first write gives
them a store of their own (@yaks/visits/visits). Republishing a listed source
refreshes the copy.

## App archetype indexing

Hosted app stores include the `archetype` vocabulary and tracker. Each entity's
`entity.archetype` references a canonical set of component tables. The SQL
reader uses these sets for presence predicates and to gather only the component
tables present in a result. Value predicates still use their normal column
indexes. Descriptors are readable but not writable by app clients; app manifests
cannot redeclare `archetype` or `retired`. The platform directory and Git stores
do not opt into this rollout.

The existing Durable Object schema fingerprint triggers a transactional backfill
on first wake after deployment. Backfill groups incomplete entities by physical
component set; it is not repeated on every request. The same installer handles
new apps and vocabulary changes. Cloudflare-owned internal tables are excluded.
If installation fails, the existing schema-refusal path prevents serving a
partially initialized store. An app that already used a newly reserved component
name needs explicit migration; its data is not silently reinterpreted.

The hourly usage request reads Cloudflare analytics and R2, not app stores.
Platform deployment does not visit app databases. Until an app wakes, its old
rows have not been backfilled. These changes use the Durable Object
transaction/request barrier, not the local harness's migration-announcement
polling. Do not run older writers against an upgraded store: they do not
maintain the derived pointers. Rebuilding all pointers is an explicit repair,
not a reason to change their values through the app API.

## Store composition

The Worker's application names its HTTP doors in `kernel.ts` and `apps.ts`, its
guide and prompts in `plugins/yaks-app/`, and its remaining connector rows in
`tools.ts`. App pages record visits through `@yaks/visits/page-views`. Store
anatomy observes the assembly and the Worker's host hooks, commands and effect
registrations in `anatomy.ts`.

`config.ts` `worker.stacks` selects the plugins, facets and words of each kind
of child: the directory, app and git stores, which the Store object serves, and
a space's stack, its Operator's store, which the Builder object serves. `gen.ts`
writes `load.ts` from those configs and package exports, using literal imports
for bundled graph, effects and tool facets, and `vocab-load.ts`, the
vocabularies alone, which `load.ts` exports again. Code that only asks which
words exist imports `vocab-load.ts`, as `vocab.ts` does, and loads about half as
much. `load.ts`, `vocab-load.ts`, `operator-load.ts`, `worker-facets.ts`,
`content.ts` (tool words and the Operator's base persona), and
`plugins/yaks-app/content.ts` (guide rows and prompts) are never committed:
bin/workspace-dependencies writes them wherever the Worker is checked out,
built, type-checked or tested, and writes them again only when a file it loaded
or read to make them has changed (`.gen-stamp.json`). The connector lists the
configured package tools with `space` and, for app stores, `app`;
`package-tools.ts` forwards their calls to the selected Store's `/call` ledger
and runner as the caller. A name a directory still lists with an older contract
is declared in its package's `listed.vocab.json` and run by its
`listed-tools.ts`, over the package's own tool, which the connector lists with a
`store_` prefix. The shared directory selects the space-bound memory save/recall
loop, with space supplied by its host, and connections validate the selected
owner and app. The Worker's own store facets live under `facets/`.

`mcp_connect` configures a person's remote MCP server in a space, in the
directory as
`mcp_server{owner,space,everyone,name,url,machine,enabled,allow,header,client_id}`:
the space the call names, else the Operator's own. That space's Operator reaches
it in turns with its owner, or with everyone it works with where `everyone`
(which only the space's owner sets, and which a server defaults to unless it
takes its owner's sign-in), each call then carrying the owner's credential; the
space's connections page lists it (@yaks/connections/mcp `reachedIn`); an app's
code reaches any server its person granted it. A server kept without `space`,
from before servers had one, reaches its owner in every space and at their own
connector, which reaches no other; connecting its address again in a space moves
it there. `@yaks/connections/mcp` uses `@yaks/mcp-client` for discovery and
calls, and `@yaks/connections` for that person's sign-in and vaulted credential.
Operators receive namespaced tools; the connector discovers the same commands at
`mcp:<server eid>` through `commands` and invokes them through `command`. Code
mode lists them under its `mcp` object while the connector's published tool
roster stays fixed. Discovery failures report to the tracker and leave a
retryable connection status command. Calls recheck ownership and the current
configuration of the named server without discovering other servers. They never
retry a remote mutation after a missing response or a sign-in challenge.

Connecting a server finds what it takes, as Claude's and ChatGPT's connectors
do: only its address is needed. Unnamed, it is called what its `serverInfo`
says, or by its host where it says nothing before a sign-in. Its tools are then
listed, and a 401 naming protected-resource metadata registers this host as its
OAuth client (`discover`), so the page goes straight to its sign-in; `configure`
answers `needs: 'sign-in' | 'key'`. The page asks only for the address;
`mcp_connect` takes a name, an OAuth client id, the header a key goes in, and
this space's machine. A client's secret is pasted on the server's dialog, which
asks for it only where a client id was named. A server a built integration names
(`integration.mcp`) with a `client` of ours signs in as that client: X Ads,
whose client is `oauth_client x-ads`. Any other server that takes only clients
it knows signs in as the person's own client, made in its developer portal with
this host's callback as its redirect URI: `signsInAs` keeps its id and secret in
the vault as `oauth_client
mcp:<eid>` (@yaks/connections `registration`), named
by the integration's `client`. `mcp_connect` names the client's id, and the
server's dialog then asks the person for its secret alone. A server can refuse
even that: mcp.canva.com answers 500 at its authorize page to a client from
Canva's Developer Portal. @yaks/connections `begin` opens a server's sign-in
page once before sending the person there, and a 5xx is said on the page in
words, naming a built integration for the same service where there is one
(Canva's, which signs in through Canva's REST API; @yaks/canva).

A server that answers 401 and names no sign-in takes a key: its integration
`mcp:<eid>` is then a keyed one, and the person gives the key on the connections
page, sent as `Authorization: Bearer` or in the header `mcp_server.header` names
(`mcp_connect` takes the header, never the key). Each space's connections page
lists the person's servers there (connected-mcp.ts `mcpPage`): each server's
state, a box for its key where it takes one, who uses it, and in its ⋯ menu
turning it off, sharing it and removing it. Where `mcp_server.allow` narrows its
tools, the menu opens the list to choose from. A removed server wears
`trashed{}` and is served to nobody; the page's trash restores it, and
`mcp_connect` with the same address brings it back too.

Every tool outside an app is one pool, each source named by an address
(@yaks/connections `addressed`): `mcp:<server>`, `connection:<connection>` and
`service:<service app>/<app>` (@yaks/connector/command-sources). A connection
offers `request` through its credential (@yaks/connections `request`), and an
integration built in here offers its own tools beside it (declared.ts `built`:
Google Calendar's and Gmail's, @yaks/connections/google-tools
`connectionTools`). What an MCP server or a connection answers is `heard`. The
Operator and the connector list and call the pool with `commands` and `command`;
an app's code does at its own `./api/commands?at=` and `./api/command` with
`at`, as the person using it, reaching only the sources that person granted the
app (@yaks/connections `grant`, a `uses` link naming no binding, read on every
call). `./api/allow` sends them to their connections page, which asks them
(connected-mcp.ts `mcpPage` `ask`, `sourceActed`): only that page grants, since
its forms are refused from any other address.

A server with `machine` runs on the machine a space's tunnel goes to: `machine`
is that space, `url` the server's path on the machine, and `mcp_connect` takes
the space's slug. It is asked through the tunnel's gateway (`tunnel.ts`
`machine`) with no discovery, sign-in, integration or connection. Each list and
each call reads anew that the row's owner owns that space, from the whole
directory; to anyone else the server is not connected. Every request handed to a
tunnel's gateway says who is asking in `x-yak-caller`, which only the platform
sets: `operator` for the owner's Operator, `connector` for the owner's own
`command` call, and `app` for an app's worker (`tunnel.ts` `reach`). The
machine's config opens each path to all of them or to the callers it names
(@yaks/tunnel `callers`), so an app in the space can't reach a path its owner
opened to their Operator. A request made in an Operator conversation carries
that conversation's session id as `x-via`, a fork's or a helper's included, and
a call from `command` carries none. A machine that is off, a tunnel with no
gateway and a path the machine has not opened leave the connection status
command and report nothing to the tracker.

A server's schema loses each `ref` it says on an argument
(`@yaks/connections/mcp` `foreign`): a graph's own MCP door names a kind in its
graph there, and this host would resolve it in the person's graph and refuse an
id only the server knows.

A machine's server that lists `comment_new` gives its owner's Operator one more
tool, `<server>__message_relay` (`operator-relay.ts`): one of the person's own
messages in the conversation becomes their comment on an entity on the machine.
The model names the entity and the message (its id, the Sent time its header
shows, or none for their newest) and supplies no words: the host reads the line
from the Operator's store, takes it only if the person wrote it (`ownWords`: an
input stamped `created.by` them with no other writer named, never the
Operator's, a helper's, the platform's, an outside agent's or a caller's on the
phone), and calls the machine's `comment_new` with those words as the
conversation draws them, without the framing the model read. That one request
says whose act it is (`Calling.own`, sent as `x-yak-by` with the person's id),
which nothing a model or an app sends can, and the machine writes it by its own
person through no session (@yaks/tunnel `owner`). Where the server also lists
`decision_answer` and `graph_show`, `choice` answers a decision the same way,
and only with a label the decision lists, read from the machine first: an answer
in the person's own words is their message as a comment.

A server a person connected can offer their Operator's page lists, drawn beside
the conversation with no model turn (`operator-lists.ts`). `mcp_connect`'s
`lists` sets them in order, each a title, the server's tool and the arguments it
is called with, and whether its rows wait on the person; each is a row of its
own, `doc{title}` + `mcp_list{server, tool, args, waits, ord}`. Jeff's are What
needs you (`task_list` over the Asks board's query, waiting), Working now
(`task_list` over the tasks a session holds) and Spend (`spend_show` with
`plans`, his plan limits against their pace). The chat page reads them all at
once, beside the conversation, and draws each under its title: the first ten
rows in the server's order, a line for what each is, a line for what it asks,
its choices, and Reply, which fills the box, the rest under one line saying how
many; an answer of words alone is drawn as its lines. Only the rows of a list
that waits count on the bar and the installed page's icon. A choice is the
person's own answer, sent through the relay's door (`answerAsTheirs`). A list
from a machine shows only on the page of the space whose tunnel reaches it, and
a machine that is off, or that takes more than 3 s, is said to be.

Every request through a tunnel to a machine counts in the page's `machine_wait`
(@yaks/workerd/timing). On 2026-11-10, ten loads of the `checks` landing page,
whose tunnel goes to the box, read the box's Asks board (50 rows) in 277–642 ms
of `machine_wait`, about 400 ms typically, against 228 ms for the same read from
the box's own CLI. The read runs beside the Operator's own (`operator_wait`,
726–1304 ms on the same loads), so it adds nothing to the page.

`machine_wait` sums every request, so lists read at once add up in it. With
Jeff's three lists (What needs you, Working now, Spend) on the `checks` page,
the box answered all three in 51–110 ms at the box, as the tunnel's Operator
caller. Through the tunnel, ten loads took 1,055–2,244 ms of `machine_wait`
while each list opened its own connection and listed the server's tools before
calling one: 15 requests a page. A server's lists now share one connection, and
a call is sent without listing first (@yaks/connections/mcp `calls`): 6
requests. Ten loads after that read 469–1,079 ms, about 700 ms typically, beside
1,021–1,782 ms of `operator_wait`.

The lists never hold the conversation back: the page waits on the directory for
which lists there are (operator-lists.ts `listingOf`), and those whose servers
have not answered when the conversation is in are drawn as a place the browser
fills from the page graph's `operatorList` rows, which also bring the bar's
count (@yaks/operator/operator-lists-browser).

That `operator_wait` was the Builder drawing the conversation, on CPU. On
2026-11-10 the `checks` page was 4.07 MB, 3.4 MB of it in 12 folds of outside
chats, each drawing the Operator's whole context again (114–121 tools), and each
read drew everything once more for its lines as data, which only the iOS shell
asks for. Five warm loads: `operator_wait` 1,114–2,117 ms, the Builder's CPU
989–1,285 ms a read. A fold now leaves out what its chat's model was told, which
the conversation draws above and the chat's own page draws in full
(operator-host.ts `threadsOf`), and a read draws its lines as data only when
asked. Ten loads after: the page 834 KB, `operator_wait` 249–592 ms (most
260–400), the Builder's CPU 179–478 ms. What remains is mostly the
conversation's own first context, about 240 KB, drawn once.

The page now draws its conversation's last 40 lines (@yaks/ux `Conversation`,
operator-talk.ts), with a button for the earlier ones, which scrolling up near
the oldest also brings, and a read draws its lines once for the page and for its
lines as data. On a copy of the `checks` store on 2026-11-13, its largest
conversation (136 lines, 180 entries) drew as 948 KB (152 KB gzipped) where it
drew as 1.42 MB (229 KB), in 201–276 ms warm against 229–321 ms, and its lines
as data took no second drawing, where they took 86–139 ms more. The page's
script grew with the page graph it mounts over the conversation: `_talk.js` 332
KB (125 KB gzipped) against 190 KB (72 KB), and the store's words beside it,
`_words.js`, 46 KB (6 KB), kept by the browser; the page mounts over the lines
the server drew.

A page reads its conversation again, and its earlier lines, as data
(@yaks/operator/operator-reading, asked of the Operator store's `/query`): each
line with the entries it is drawn from. A line that draws what a model was sent,
its instructions and tools, comes as drawn with its fold closed, and opening the
fold fetches them. On a copy of the `checks` store on 2026-12-23, the data of
its 12 longest conversations without those two was 41–57% of their HTML (84–105%
gzipped); with them it was up to 3.4 times the HTML, and 9 times gzipped.

A Store imports its graph and effects facets before opening its boot
transaction, then binds them with `@yaks/host` over its storage, vault, blobs
and named mail sender. Cold reads owe no start-up work. A deployment calls the
registry's start-up door to install providers and integrations and seed the
directory's schedules. The configs retain each store kind's existing words; an
app's own vocabulary shadows the configured words in its store. New internal
control documents carry `reserved: false`: their effects compose without taking
names away from app components.

## The directory's recovery point

Take one just before a risky write to the directory (`yak/platform`), and keep
the answer outside the directory, on the task the write is for:

```sh
yak --host yaks.app admin_store_inspect --space yak --app platform --recovery --as admin@bot.yak.sh
```

It answers `{"recovery": {"bookmark": "…"}}`, Cloudflare's name for the state
the object's storage is in, and changes nothing. Cloudflare keeps the history
for 30 days. Keep the bookmark, not the time: a bookmark looked up by time can
stand earlier than the time asked for and lose rows written before it (T-10450).

To put the directory back to that bookmark:

```sh
yak --host yaks.app admin_directory_restore --bookmark '<bookmark>' --as admin@bot.yak.sh
```

**A person decides to run it.** Everything written to the directory since the
point is lost, sign-ins and access changes included, and an effect still owed at
the point is owed again, so a letter already sent can be sent twice. Only the
platform's admin may ask, and `store_restore` never reaches the directory.

The answer's `from` is the way back: the bookmark from just before the restore.
It is also kept in the `BLOBS` bucket under `.store-restores/yak/platform/`, and
the `--recovery` read above lists every restore asked for with its `from`, so a
call whose answer was lost can still be undone.

A restore puts the directory's revision (`directory-revision`) back with the
rows, while everything that heard from it keeps the newest revision it heard. So
the restore (@yaks/directory/directory-rewind) carries the revision across:

1. It takes a serving fence, as a write does. The copy stops answering, every
   regional lease is revoked or runs out (at most 30 seconds), and the fence's
   revision is above every one given out.
2. It keeps that revision and the regional epoch in the bucket, schedules the
   bookmark and restarts the object.
3. The next instance commits at that revision before it answers any request. The
   serving copy empties and follows it, app stores accept it, and regional
   copies take fills at the kept epoch.

Every start of the directory asks the bucket whether a restore is owed this. If
the bucket fails or takes over 1.5 seconds, the directory takes a new fence
instead, which is above every revision given out too. It reports a read that
fails, one still unanswered 30 seconds later, and a late answer that says the
directory should have stayed shut.

The path is tested in memory (directory-rewind_test.ts, directory-fence_test.ts)
and was run on Cloudflare on 2026-12-25, on staging's directory (about 2,000
entities) with made-up rows, never on the live one (T-11407):

- **Restore:** the row from before the bookmark stood and the one written after
  it was gone.
- **Way back:** restoring the answer's `from` brought the lost row back and
  dropped the two written in between.
- **Revision:** the first restore answered at 18781404. The way back started
  from a file older than that and answered at 18781407, above the two writes
  between.
- **Apps:** an existing app's store answered reads and took a write after each.
- **Unavailable:** the directory gave no answer for 8.0 s, then 8.4 s, and reads
  of the app waited as long. One directory read, in flight at the first restart,
  failed; the others waited and were answered. The restore calls took 9.5 s and
  10.1 s.

The live directory is larger, and its time has not been measured.

A restore across a store move was run there on 2026-12-27 (T-11765), with
`journalRule` moved and the directory switched to versions:

- **Turn the rule off first.** A directory restored to before a move owes it
  again, so a build where the rule is not `live` must be serving before the
  restore. The switched directory kept working on that build.
- **Sign-ins newer than the bookmark are erased.** Their holders get a 401 until
  they sign in again.
- **Deletes need graves.** Rows found by `.created.at` and `.updated.at` since
  the bookmark leave out every row deleted since.
- **History:** at the bookmark, every change, transaction and grave read as it
  did before the move. The way back brought the versions and later writes back.
- **Unavailable:** 8.3 s without an answer; the calls took 10.4 s and 11.3 s.

### Putting it back while held

`admin_directory_restore` needs a directory that starts, and it loses every
write since the bookmark. `recoverHeld`
([@yaks/directory](../../packages/directory/README.md#putting-the-directory-back-while-held))
needs neither, and carries the later changes across. All of yaks.app is
unavailable meanwhile, and a person decides to run it.

1. Set the kernel's `RESTORE_KEY` secret to a new random value.
2. Land one commit that sets `RESTORE = "on"` under `[vars]` and leaves any
   store move that is being undone not `live`. Every later build then carries
   the hold. A hold deployed only by hand is lifted by the next push to main.
3. Check the hold at the restore door: `POST /_restore/directory` without the
   key answers 403 while held and 404 while serving. Public pages prove nothing,
   since the edge goes on answering them from its cache.
4. Run `recoverHeld` with the bookmark, on a private disk, and read its plan
   before agreeing to it. Where the file can't be read, name the last bookmark
   that can and the seats somebody has verified. One of them has to be an owner
   of the platform's space other than its admin. On production that is Jeff's
   seat, `fa3e3990-3d75-4037-8cb0-e554022e7f26`, checked against his sign-in
   address on 2026-12-27.
5. Once it has finished, land the commit that removes `RESTORE`, delete the
   secret and delete the copies.

From the rewind until the last comparison passes, a mark in the `BLOBS` bucket
keeps the directory closed even if the hold is lifted. A second mark in the
directory's own file closes it to a start that can't reach the bucket, and to a
build too old to read the first (`@yaks/directory/unreconciled`). It is written
by the first call after the restart, which `recoverHeld` makes within a second;
if that call never comes, keep the hold on and run `recoverHeld` again.

## Store archetypes

User apps, the platform directory, and the Git object store compose the same
read-only archetype vocabulary and tracker. Each retains its own domain
vocabulary; enabling classification does not give Git objects app components or
make the platform directory a user app. The HTTP authorization paths are
unchanged.

The existing schema-fingerprint initialization barrier installs the tables and
backfills physical component membership in the same transaction. It runs once
when that fingerprint changes, not on each read. Git object insertion and
directory writes already go through the graph; no separate SQL writer was
introduced. Git object IDs and external content hashes are unchanged.

Existing stores upgrade on their next request. The directory is normally active;
the Git store wakes when deploy/history/clone operations use it. The hourly app
usage sweep is not a guarantee that the Git store has woken. Dormant stores are
not all migrated when code is deployed. Backfill is synchronous; a large store
will pay its initial migration cost before serving that request.

The rollout adds an `(archetype, num)` index: without it, SQLite sorted every
matching entity before applying the default page limit. Classification still
adds descriptor work, so narrow, homogeneous stores are not guaranteed a
speedup.

## License

yaks.app, this directory, is under the Functional Source License, FSL-1.1-ALv2
(`LICENSE.md`), from 2026-09-22 forward: each version becomes Apache-2.0 two
years after its release. The rest of the repo is Apache-2.0 (the root
`LICENSE`).

### App-scoped graph web page

`/<app>/_web` serves @yaks/web against that app's store. This reserved door
requires a signed-in space member/owner (not a public visitor or an app-only
guest); assets and identity use the same check. Refusals are the app API's JSON
envelope. The page declares `/<app>/api` for its wire and uses the signed-in
person as the Inbox target. `/<app>/api/vocab` answers the shared docs+keywords
wire, including borrowed docs; the Store's internal `/vocab` remains the app's
manifest. The ordinary `/api/query` serves archetype rows and tallies already.
The Inspect link opens `/<app>/_web/inspect`, the inspector over the same store
and signed-in account. Its entity and query addresses stay under that mount;
reads, writes and subscriptions use `/<app>/api`.

Deployment preparation builds the package assets into ignored `public/_web`,
including the inspector in `public/_web/inspect`.

`/admin/<space>/_web` mounts the same page over a space's Operator store, and
`/admin/_web` over the directory's, for the platform's admin alone and
read-only. What each draws with is a plugin list in config.ts,
`inspectorPlugins` and `directoryInspectorPlugins`, built as
`public/_web/inspector.js` and `public/_web/directory-inspector.js`. Both wear
the admin's choice of yaks.app's skins, built as
`public/_web/inspector-<skin>.css`, and the directory's offers only the pages of
@yaks/directory in its sidebar. A person's view loads none of those renderers.
The directory's socket is its `/person/ws`, opened with the kernel's
administrative vouch and no writer.

### Remote terminal inspector

`yak inspect --app <slug>` (or `--app <space>/<slug>`) resolves the app at
`GET /api/app?app=…`, then reads its ordinary `/<app>/api` wire using the
caller's saved account credential, including the socket handshake. Members and
owners keep the app's own access; invalid credentials and cross-space narrowed
grants are refused in the app's JSON envelope. No option keeps the local
inspector unchanged.

App stores compose @yaks/vocab's schema entities, without the journal.
Component/property pages use ordinary queries, answered from the vocabulary the
store is served with (@yaks/code/graph): a deploy writes no description row, so
a first deploy costs the app's own rows, not a copy of the platform's words. A
query naming a description component or entity reads past the rows stores
described before, which stay standing, unread: deleting them would incur billed
writes. A query naming neither, a census or a search, counts and finds only what
the store holds. The platform's own two stores speak no description words. Their
release is the Worker's, so every commit on main owes their deployment pass
(start-up effects, planner statistics) once: the first request under a new
version arms their alarm for it and is served at an ordinary wake's cost.
Planner statistics a pass owes, in any store, are analyzed a table at a time
from the alarm (@yaks/sqlite `analyze`). Schema changes retain unchanged FTS
indexes and writers. Classification audits are explicit repairs, not release
installation work. The inspector omits history when its vocabulary has no
`_change`. An app store whose words no longer keep a journal keeps the history
it already holds. Schema rows are excluded from ordinary page listings unless
named explicitly, like other platform-owned rows.

## Space operator

`operator_chat({space, say})` starts a private task and a native harness fork of
the caller's main Operator conversation in the space's existing Builder object.
`say` can be a short request or a design. `operator_run` is an alias with the
same arguments and behavior. It uses the connector's tools to read and change
that space's apps, files and rows. A renewed space scope applies to each tool
call. Model requests charge the space's shared dollar budget as they answer;
there is no round limit.

A directory listing may withhold kinds of model output (@yaks/connector/listings
`withholdsOf`): calls to `/mcp/claude`, the address Claude's directory lists,
start no image, video or audio model and omit platform-admin, machine and
coding-session tools and the ChatGPT-only upload tool. Omitted tools cannot be
called at that address. A custom connector in Claude, at `/mcp`, and every other
client are withheld nothing. The limit is kept on the conversation as
`withholds`, and on the helpers, wakes, notes and handoffs it leaves behind.

The result includes `task`, `session`, `text`, `status`, `model` and `cost` in
USD. After 25 seconds of work, a call returns its progress while the task keeps
running. A settled call returns its answer; otherwise use `operator_read` for
the progress and eventual answer. `cost` counts model use recorded so far. A
deploy that resets the Operator under a call to `operator_chat` or a
conversation tool has the kernel send it again under the same call id, which
names its words, so they are said once. `operator_read({space, task})` returns
entries newest first, with a task's recent comments and sessions. Each page
defaults to 64 entries and 65,536 UTF-8 bytes of JSON. Set `limit` (up to 256)
or `maxBytes` (up to 10 MiB) to change those limits. If `earlier` is present,
pass `earlier.before` as `before` with the same task and options;
`earlier.count` counts remaining entries. To read task comments or sessions
separately, pass `section:
"comments"` or `section: "sessions"` and use that
section's cursor. If `oversized` is present, raise `maxBytes` to at least
`oversized.bytes` and retry the same page. The cursor never skips an oversized
entry. Use `since` for an inclusive timestamp filter and keep it on continuation
pages. `context: true` includes model instruction snapshots. Omit `task` to list
recent tasks, or continue work with `operator_chat({space, task, say})`. A
settled model turn may be a question: the operator can complete a task through
`task_update` after finishing it, and a task still open when its chat closes is
settled with it (below).

The space's tasks and goals are kept in its Operator's store. An Operator holds
@yaks/task's and @yaks/goal's tools as the packages declare them: `task_new`,
`task_list`, `task_update`, `goal_new`, `goal_list` and `goal_update` (a goal is
never finished; `satisfied_by` links the work that serves it), and
`decision_new`, its question to the person it works for, who answers it in
Updates. The connector lists the same task and goal declarations
(@yaks/operator/operator-work `shared`), each taking `space`, for a member who
writes there. A call is written to the space's Operator store through its
`/apply` (@yaks/operator/operator-calling) and runs there as the caller.
`task_list` takes `.in=` in its query as `graph_query` does: an app, by its slug
or its `<space>/<app>` address, lists the work filed under it, and the space's
own slug lists all of its work (@yaks/operator/operator-filing `listedUnder`).

The fork inherits the main conversation's completed context. Each caller input
and reply stays in the fork. Five minutes without another input closes a settled
chat, after its helpers finish, and writes one passive notice in the main
conversation: what was asked, the final report, and outstanding work. Stopping
or failing closes it immediately. The notice starts no model turn. The quiet
interval is recorded as `spawned.quiet` in milliseconds; the object's alarm
reconstructs its deadline from the newest input's timestamp after a reset.
Closing marks the chat `completed{}` so later alarms skip it, and settles its
task in the same commit (@yaks/session `childNotice`): done, or cancelled with
the reason when the chat failed or was stopped. A new input clears those marks;
closing again updates its existing notice. Each turn uses the caller's current
permissions.

`session_spawn({space, task, chat, model?, report?, machine?})` (@yaks/spawn)
queues a helper on `task` under the private chat named by `chat` (its task or
session id), and answers `{session, parent}` immediately. What differs here is
lent to it (@yaks/operator `helpersFor`): whose chats, the model, the person's
machine. The helper holds the task's claim, opens on what the task says
(@yaks/session `opening`), and its report is kept there as a comment.
`helper_spawn` is the tool's older name: it takes the same arguments, and from a
caller that names its chat as `task` and sends a `brief`, the brief becomes the
body of a task made for the helper and closed when it finishes. The helper uses
the caller's permissions and the space's shared budget. `operator_read` and
`operator_stop` accept its session id. Helpers report by passive notice to the
thread that started them; their results are included in that chat's closing
notice. A failure also reaches the main thread immediately, and a question filed
with `decision_new` sends a passive notice there pointing to the choices in
Updates. Routine helper completions start no model turn in either thread.

With `machine` (a space the caller owns whose tunnel goes to their own machine,
as `mcp_server.machine` names one), the helper runs on that machine instead of
in the sandbox, for the space's Operator alone and only where the machine
already answers its steps (@yaks/operator/operator-machine `machineFor`). The
machine is asked once, `POST /session/spawn` through the tunnel
(@yaks/spawn/routes), with what the task says, its title and the model; it files
those words as a task of its own and starts an agent on it through its own spawn
path and providers, recorded `by` the persona its tunnel config names and `via`
the session standing there for the chat. Here the helper is the same child of
the chat, holding the claim on the task here and
`operator_machine{space, task, session, names}`, and nothing here runs it. The
run's report knocks that standing session, the machine tells it back on the
`machine` channel naming the task (`about`), and those words are the helper's
answer (@yaks/operator/operator-machine-helper `machineReport`), reaching the
chat as any helper's report does. A stop of the helper here (`operator_stop` on
it or the chat above it) asks the machine to stop the run, `POST /session/stop`
with its session there, as an effect of the helper's stop entry
(`operator_machine_stop`, @yaks/operator/operator-machine-helper
`stopOnMachine`). Words the helper is given here, such as a comment on its task
or a `session_send`, are said to the run the same way, `POST /session/send`
(`operator_machine_tell`, `tellOnMachine`). Another member's comment is not: the
run has its person's shell and asks no tap, so those words stay on the task. The
machine opens these paths to the Operator by listing them under its tunnel's
`callers.operator.routes`.

`operator_retry({space, request})` runs a request that could not finish again,
as itself, once its cause is fixed: its failure and the answer that told of it
are dropped, and its intake runs anew.

A conversation that could not finish because yaks.app failed is taken up again
on its own once that bug is fixed (`@yaks/operator/operator-rerun`). Its report
names the space as whose stopped work it is (the tag `rerun`), and the
conversation keeps the fault the report was filed under (`stalled{fault}`). The
platform tracker's resolution of the bug (`bug_settle`) hands the space those
faults through the kernel's `Reruns` entrypoint. The space's Operator resumes
each stalled conversation once per bug. App repairs resume on the `error`
channel in the same app task, without sending a member an update. Other
conversations resume on the `fixed` channel, whose turn tells the person how it
ended. Nothing is posted to their Updates for them.

The Operator's model is a row, changed live with no deploy. The directory's base
persona (operator-persona.ts `BASE`) names it by `using{provider, model}`,
pointing at the model's own row, `model{name, context, …}` with its
`price{input, output, …}` beside it (@yaks/operator/operator-model).
`yak admin
model <name or O- id> [--provider <name>] --as admin@bot.yak.sh`
copies the box's `O-` row of the model there whole, its price included, and
points the persona at it; the next turn of every Operator runs on it. A space's
own persona may name another by its own `using`, or its person's machine
(below). Where neither names one, or a provider the Worker lacks the keys of
serves it, the Operator runs on the first of config.ts `agents.operator` whose
provider the Worker holds every credential of: `gpt-6.2-sol` on OpenAI when
`OPENAI_OPERATOR_API_KEY` is set, `claude-opus-5-6` on Anthropic when
`ANTHROPIC_API_KEY` is, and otherwise `@cf/zai-org/glm-5.3` on Workers AI. Each
provider is served by a plugin config.ts `operatorProviders` names, lent the
platform's transport and keys (providers.ts); no layer imports a provider. Its
OpenAI is always on `OPENAI_OPERATOR_API_KEY`, never the images key, which may
use only the picture models. Image generation and app model calls keep their
existing credentials. An input asking another model gets it where the directory
holds its row or its provider lists it, and the Operator's own otherwise. Every
step, a summary included, is priced and bounded by the model's row in the
directory, and by its provider's list (then @yaks/model's) only where no row
says. The Operator delegates with `fork({title?})` by default. The fork inherits
the conversation through the request the Operator answered, with one system
instruction supplied by the harness. It answers as the Operator in the original
conversation and on the channel where the request arrived. The reply is a
passive delivery receipt, so it starts no turn. A reply to an earlier message
quotes that request. The Operator uses `spawn` with a task at the fork cutoff
(64,000 input tokens, or half the model's context window if smaller) or when the
work needs a different model. A fork can use `spawn` for a separate part that
needs a fresh helper. Work is charged to the same space. This entry accepts
text. Picture attachments and the email, chat and SMS interfaces are separate
work. Interrupted requests remain in the graph and can be continued explicitly;
they do not resume automatically.

A platform admin who owns a space with a tunnel can choose to be answered by
their own machine instead (@yaks/operator/operator-machine `machineFor`, the one
place that says admins only). The choice is the space persona's
`using{provider, model}` naming the provider `machine`; no persona names it
unless its owner sets it, so by default their Operator runs on the hosted model
like everyone's. Once chosen, words of theirs that name no model record
`using{provider: machine, model}`, the model the persona names, else the first
config.ts `agents.machine` names. The provider `machine`
(`provider{name, transport: 'machine'}`) is @yaks/model's forwarding provider
over the space's tunnel (tunnel.ts `machine`), so each step is a POST to
`/model/step` on the machine, which answers it from the providers its own config
serves, by the model's name. The space is charged nothing for such a step, and
no price is asked for its model. Anyone else's turn in the same space (a
member's, a stranger's text, a form) runs on the hosted model as before, and so
do words that name their own model, as a call's do. `operator_chat` takes
`provider: "machine"` with a `model` from the machine's owner alone. The machine
answers only the conversation itself: what it starts (a `fork`, a `spawn`, a
`session_spawn` naming no `machine`) runs on the hosted model as every
Operator's helpers do, the stronger one where it asked the machine for its
stronger one (@yaks/operator/operator-runtime `children`, @yaks/session
`ChildLimits.using`), and the space pays for it. A helper runs on the machine
only where `session_spawn` names it.

A step the machine fails before its first output (the tunnel or the machine does
not answer, a provider's allowance is spent, a provider takes no such input) is
asked of the next model `agents.machine` names, where it names another provider
of the machine's, and then of the hosted model, which the space pays for
(@yaks/model/machine `falling`). Every step asks the machine first, so nothing
needs resetting once it is back. The first step of a conversation that falls to
the hosted model writes a line there (`hosted_fallback{code}`) telling the model
to say so once; the line stands until the machine answers that conversation
again, which marks it `completed`.

Only the owner's own words, and words that tell him something failed (a break to
fix, what another conversation raised), fall that far. A turn bringing routine
news nobody asked for at that moment (a knock from his machine, a wake-up, a
subscription: the channels @yaks/operator/operator-source `UNASKED` names, and
scheduled work's helper) has no hosted leg, so the space never pays for it. Its
ask is left owed (`provisional`) as a wait (`retry.defer`), which spends none of
its run's tries and files nothing, however many days the machine is away. The
runner leaves it alone (`answers`) until the machine looks able: once a `HEAD`
of `/model/step` through the tunnel answers under 500, looked at once a minute
at most, or, where the machine's providers refused it, an hour after it failed.
Knocks that arrive meanwhile are lines of the same conversation, so when the
machine serves it, one turn answers all of them. Words the owner gives meanwhile
owe a run of their own, which does not wait.

Measured on 2026-11-10 on the Operator page's socket, in the owner's own
conversation: a step on `sonnet`, served by the `claude` CLI on his machine,
typed its first text 4.1 s after the page was sent his words, and its reply had
landed 1.5 s after that. Its prompt was 73,437 input tokens, 66,464 of them
cached. The turn before it, the same prompt uncached and answered in one word,
took 6.1 s from the ask to its reply.

Where such a step's time goes, measured the same day from the Worker's "yak
operator ask" log lines (@yaks/operator/operator-runtime `asked`) and on the
machine. These are six one-word `sonnet` turns of about 71,000 input tokens:

1. The Worker before it sends the step (`at_submit`): 0.8–1.3 s, spread over
   about six stages of store and directory reads, the largest 0.4 s.
2. The tunnel to the machine (`machine_wait`): 0.2–0.5 s.
3. The machine's `yak serve` before `claude` starts: 0.05–0.2 s.
4. The `claude` CLI's own start: 0.4–0.6 s.
5. The model's first token: 1.3–2.6 s. A three-word `sonnet` prompt takes
   1.35–1.45 s, and `haiku` 1.25 s, so neither the model nor a cached prompt's
   size accounts for much of it.

Each step had sent the transcript as one string, which missed the prompt cache
whole. Since @yaks/claude sends it as blocks the next step repeats, a step reads
all but its newest items from the cache: in that conversation, consecutive steps
read 70,189 of 70,717 tokens, where they had read 68,544 of 70,922. Its
transcript is short, so first text barely moved: 2.7 and 3.5 s from the words,
after 3.2 and 4.5 s before, within the model's own variance. The saving grows
with a conversation's length.

The Worker's own share, measured again the same evening on warm one-word turns
in the same conversation, fell from 0.8–1.3 s to 0.36–0.53 s. Each step's "yak
operator ask" line now carries a `trace`: every directory, store, vault, copy
and machine wait, as `<began>+<ms> <wait> <what it asked>`, in ms from the
step's start. It showed two directory round trips in a row, each 0.19–0.33 s
from that conversation's object: the space, the person's reach and seats, the
spaces that let the Operator in and the admin check first; then the person's
Google connections, their MCP servers and the home space's page, which waited
for the step's context.

Those now go in the first batch too (@yaks/operator/operator-runtime `working`).
The step's early context needs only the person and the space's eid, its narrowed
directory waits for the reach only to look past the space (@yaks/identity/grants
`narrowed`), and an administrative step reads its own space's role and apps from
the person's seats and reach instead of the space's page. Measured on six warm
turns in the same conversation, `at_submit` came 145 ms after the first batch's
last answer, and now comes 40–65 ms after it, once the vault has answered the
Google sign-in client. The batch's own last answer came later, though: 0.35–0.72
s for its 14 directory requests, where the first 6 had taken 0.27–0.58 s. Its
first answer still comes at 0.11–0.39 s, which suggests the directory answers
the batch's requests one after another; that is not yet read from its own side.
Time to `at_submit` is about what it was: 0.40–0.77 s, against 0.36–0.93 s the
same day.

The machine's own checks (`machineFor`) are answered from the first batch, so
`at_request` to `at_submit` is nothing.

The machine's share of stage 4, measured the same day through `/model/step` on
the machine itself, in one-word `haiku` steps 3 s apart. With one `claude`
process started for each step, first text came 858–2949 ms after the step was
sent (median 1145, ten steps). @yaks/claude now answers each step from a process
started before it (packages/claude/README.md): 612–2015 ms (median 876, ten
steps), and 1293 ms for the first step after `yak serve` starts, which finds
none waiting. The model's own time varies by more than the 0.25–0.3 s saved; the
fastest steps show it, 612 ms against 858.

#### Operator turn timings

The platform admin's [Operator timings](https://yaks.app/admin/operator-timings)
page joins
`turn_part{turn, phase, at, ms, name, model, first, last, cache,
cached, uncached, budget, space, session, commit}`
by the accepted request ID. The browser clocks Send to the store's receipt, the
“Message saved.” acknowledgment, and the first painted reply text. The server
records edge intake, the Builder round trip and store wake, time waiting to take
up the request, context assembly, session admission, the `fork` tool's
admission, and each tool invocation. It records when a streamed call is ready
and how long a saved call waited for dispatch. A fully streamed read can begin
while the model is still writing, through the same effect that runs completed
calls. It records model input counting, spend reservation, provider submission
to first output and first text, last streamed text and completion, and store
acceptance to the turn's end. Model-only tool responses have first output and
completion but no last text delta. Cache status is known when the provider
reports its cached input count.

Server and browser durations use their own clocks. Browser first-word
measurements require the conversation to stay visible from Send through the
first paint. A new conversation inherits the Send clock from the page that
opened it. Hiding the tab or conversation ends paint measurement. The trace
keeps model and tool names, timings and token counts. The browser sends a small
report for each observation, and timing uses the existing tracker queue and no
model tokens. A budget breach files a `Slow turn: …` warning with the turn ID
and its admin trace address. The warning counts in the tracker digest without
opening a bug. A step several turns share is recorded in each, and files one
occurrence. A tool's `waited` stage, such as the `wait`s an `app_preview` was
asked for, is its caller's choice rather than latency, and the budget does not
count it. For a connected MCP tool, `mcp_call` measures the SDK call through
receipt of the result, including protocol setup if the SDK session was cold. The
full tool time includes platform access checks and credential lookup; for a
cached client those happen before `mcp_call`. The server's own time is not
yaks.app's latency, so the tool's budget leaves `mcp_call` out and holds only
the platform's part around it. A text's send to its phone provider is traced as
`carrier` at phones.ts, and a tool that texts, such as an approval_request
texting its link, is held only to the time around it.

An outlasting tool reports `outlast_rpc` from the caller beside the stages
returned by Outlast. The RPC includes the run, so these times are not additive.
`outlast_sends` appears when the caller sent more than once; it counts attempts.
`outlast_failed_rpc` and `outlast_backoff` show time in failed attempts and the
pauses between them, respectively.

An Operator's `app_preview`, `app_test` and `app_deploy` run in Outlast too, so
their reads and compiles stay out of the isolate its conversations share. An
Operator that restarts under one asks Outlast how the run ended.

Before turn traces, `operator_wait` in Server-Timing measured requests to the
Builder, such as the page open in C-1303. The session's `fixed{parts}` splits
the fixed input token estimate by persona and tool. The ask records the
provider's usage and allocates it across context in `context_parts{parts}`.
`result{call, ms}` records an individual tool result. The "yak operator ask" log
proved T-154482's machine-side comparison and T-155323's Worker-side breakdown.
The first moved Claude process startup off the path and kept more of the prompt
cached. The second batched the early directory reads. The browser interaction
tracker had budgets for presses, saves and page opens with a timing digest,
while T-127095's broader benchmark work remains open.

On December 2, two hosted `gpt-6.2-sol` steps in Jeff's space reached their
first provider output in 2,971 and 6,277 ms from the step start. Pre-submit took
1,582 and 4,421 ms, of which 964 and 2,683 ms elapsed before entering provider
accounting. Pricing to submission took another 533 and 1,630 ms. The first step
was a `tool_load` call and sent no reply text. The two steps used 27,976
uncached input tokens and 15,504 cached plus 14,354 uncached tokens,
respectively. Five one-word requests sent directly to the same model on the
Operator's OpenAI project reached first text in 1,128–1,846 ms with a 1,175 ms
median. Those requests used 4,449 input tokens each. The hosted steps took 1,389
and 1,856 ms from submission to first output.

Six November 24 browser requests in Jeff's space spent 1.46–41.36 s from store
acceptance to the message entering the harness. That interval mixes queue delay
and intake. The new trace measures each separately, and the browser acknowledges
acceptance before either finishes. Model preparation reuses the payer and seat
reads and overlaps counting input with finding the payer's visitor share.

The first visible word has an initial 2,200 ms budget, using the earlier
two-second target and the fast end of Jeff's intake samples as reference. The
100 latest recorded tool results in that space had a 567 ms median and 14,422 ms
p95. Most tools get 2,000 ms. The observed slower tools start at 4,000 ms for
`app_errors` and `app_files`, 5,000 ms for `graph_query`, 6,000 ms for
`app_deploy` and 12,000 ms for `app_preview`. The `sandbox_ship` and
`sandbox_wait` tools get 120,000 ms for their external work. These are initial
allowances for the traced operations.

What the Operator is told is two personas, worn through @yaks/persona
(operator-persona.ts). The yaks.app Operator persona is kept in the directory:
its own text is the general guidance, written by the code only where there is
none, so a person edits it there; it contains what the Operator knows because of
code (the connector guide, how its conversation and forks work), each declared
beside that code and rewritten when its text changes. Each space's own persona,
in its Operator store at the space's eid, is worn on it (`persona.base`): it
contains whose it is and what it is called, and its text is the space's to
write. The runner wears both on every ask (@yaks/harness `wear`), so an edit to
either reaches every Operator on its next turn, and `sending.instructions`
records what each ask was sent. After them come where it is: the apps in reach,
what the person has said here, and the spaces it reaches
(@yaks/connector/app-roster). What a tool is for is said in that tool's
description, where the code gives it.

Model spending reserves each provider call's maximum in the directory before
submission. The atomic reservation debits the space's shared model and voice
budget; settlement releases unused dollars once, and an uncertain submitted call
keeps its maximum unavailable until its receipt can settle. A late receipt never
resets or refunds another month's meter. Provider-reported cost exceeding the
quoted maximum is a defect, not a charge silently clamped to the cap.

Token-model bounds reserve the prompt's own input bound (@yaks/model
`promptBound`: its size, built before the call, never above the published
context window) at the most expensive input/cache tariff, then limit output to
what remains. A prompt with media, or one continuing provider-held history,
reserves the whole context window: GLM-5.3's 1,048,576 tokens at $1.40 per
million is $1.4680064. Unknown bounds refuse before generation. MiniMax music's
fixed per-track tariff is bounded; speech with post-generation-only pricing and
ElevenLabs' measured output-duration tariff require a verified bound before a
new call can be bought. Existing paid receipts remain recoverable.

## Graph trash

An app’s owner or editor can read retained removals with
`GET /api/trash?eid=<entity-eid>` (repeat `eid` for several entities). The
answer is a list of `{id, at, bundles}` transactions, newest first. Omit `eid`
to read the twenty newest transactions. `limit` selects up to 100 transactions
and `after=<transaction-id>` continues the list. `id=<transaction-id>` selects
an exact transaction, including one older than the first page.
`POST /api/trash/restore` with `{id, eids: [<entity-eid>]}` restores one
transaction, preserving later values on rows that survived the removal. The
response is `{bundles, notices}`: applied patches and any names changed to avoid
a collision. Restoring keeps the archive.

Directory code uses `Directory.trash(eids)` and
`Directory.restoreTrash(id, eids, headers)` through the same Store boundary.
Directory archives are kernel-only because they can retain credentials and
private rows. `Directory.purgeTrash(id, eids)` is reserved for a person’s
explicit choice through the shared confirmation page. Public app clients cannot
purge retained transactions.

After a confirmed purge removes the live entities,
`Directory.purgeTrashEntities(eids)` discards their retained before-images from
every transaction while keeping other entities in those transactions. This runs
after the last destructive write so that the purge itself does not leave another
recoverable copy.

## Backup witness recovery

The witness is the private `yak-sh/backup-witness` repository on GitHub. The
nightly backup and erasure publisher send directly to GitHub; the box does not
relay either write. The GitHub key is scoped to that repository, not the coding
repository. The GitHub Free organization plan does not provide rulesets for this
private repository. A Contents write key can change past records in new commits,
and without branch protection can also force-push or delete refs (other than
GitHub's restriction on deleting the default branch). Do not enable the backup
until the witness's write permissions and recovery procedure have been reviewed.

1. Stop the source and its erasure publisher, if either is still serving. On a
   trusted machine, sign in to GitHub independently of Cloudflare and obtain
   read access to `yak-sh/backup-witness`. Check the repository's Activity for
   unexpected commits, force pushes or branch changes. The box records the last
   good head and erasure number
   ([how to read it](../../docs/yaks-disaster-restore.md#where-the-witnesss-head-is-recorded)):
   verify that head is in the current head's history and inspect changes since
   it. If the witness may have been altered, stop and recover verified receipts
   before restoring. A consistent rewind can still look valid if the tail has
   not gone below the backup's cut.
2. Select a retained UTC date. Read `roots/run-YYYY-MM-DD.json` from `main` for
   that date; do not select a root from a Backblaze bucket listing. Read the
   erasure tail in `erasures/ledger-yak%2Fplatform/through.json` (`0` if no
   receipt has ever been recorded). `%2F` is literal in the directory name.
3. Use [`@yaks/backup/github`](../../packages/backup/README.md#github-witness)
   with the selected repository and branch and a GitHub Contents read-only key.
   Pass `anchor(date)` to `restore` and pass `exclusions` as its evidence
   `witness`. Supply the age recovery identity and a Backblaze read-only key
   independently of Cloudflare. Use the `nights/` destination prefix for the
   root and `erasures/` for the evidence destination, both under the backup's
   configured prefix. Expect source `yaks.app`, compatibility `yaks.app-1`, and
   ledger `yak/platform`. Verify every receipt through the witness tail; do not
   resume the directory's erasure ledger below that number.
