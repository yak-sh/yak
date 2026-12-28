# Workers Builds, deploys and rollback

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
  It puts the kernel, the Store and Builder hosts and
  Site back together, with immediate object updates; `--staging` rehearses it on
  yaks.fyi. The Workers that go live after the kernel stay as they are.
- No Worker goes live until Cloudflare has accepted every upload of the build
  (@yaks/cloudflare `stagedDeploy`), so a refused upload changes nothing. A new
  Worker, a pending migration or a binding to something new in the same build is
  only checked at its turn.
- A deploy asks the app probe once its version is live, and fails with
  `production is failing on the version just put live` when it doesn't answer.
  The version stays live: roll back or fix forward. Cloudflare refuses an upload
  whose eager modules use randomness, timers or I/O as they load, but not one
  whose `import()`ed modules do. Those are lent randomness
  (@yaks/workerd/lent); a timer or a fetch at load still fails every request
  that opens the module.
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
