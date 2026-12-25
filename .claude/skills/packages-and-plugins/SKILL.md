---
name: packages-and-plugins
description: >
  Use when adding/moving @yaks packages or plugins, changing exports or facets,
  wiring plugins, fixing import cycles, publishing to jsr or landing with
  --allow-revert. New package boundaries need design-docs; vocabulary is
  vocabulary; reading composed wiring is platform-visualize.
---

# Packages and plugins

The repo is one library cut into many `@yaks/*` packages under `packages/`, plus
`workers/yak` (the entry that starts yaks.app's platform kernel on Cloudflare)
and `apps/`. Every package is also a plugin: the parts a running graph needs are
its subpath exports, called facets, and a config decides which packages a
process loads. Nothing else wires the platform together. yaks.app and yak.sh are
two such configs over the same plugins; they differ in which are listed and in
the ones that supply the machine underneath (M-672). Code that still belongs to
one side alone moves into a plugin both list (T-10533). `yak` reads the config and composes what it lists;
even `yak serve` is a plugin's tool (@yaks/api). packages/README.md indexes the
packages, and packages/cli/README.md ("A plugin is a package, and each part of
it is a subpath export") is the reference for facets and `compose()`, which
lives in packages/cli/host.ts.

## Walls and furniture

Inside a package is furniture: mess there is cheap, and you can rearrange it any
time. Between packages are walls, and walls are expensive to move once people
live in them. The owner draws the walls. In his words (M-38025):

> i'm fine with some mess inside each package that i don't see, but it's harder
> to re-organize the packages later and agents tend to stuff things wherever,
> rather than designing clean modules

> It's the modules and their interfaces that need my attention.

The pull you'll feel is toward the nearest code. You're in workers/yak, the
helper you need would fit right there, and the local choice always looks fine.
Many such choices make the "stuffed wherever" shape: a helper living in the
platform, a second copy of an idea growing inside whichever package first wanted
it. Against that pull, every idea already has, or should have, one owner. So the
first move is to find the package that owns the idea and grow it. A new package
is a new wall, and a design says what it owns, what it offers and what it
depends on before it's built (`design-docs`).

A task's package list identifies its subject. Consumer, documentation and test
updates that the change requires belong to the same task wherever they live;
separate task-tree items still remain separate work.

What the walls are made of:

- **One home per idea.** A move deletes the old copy and moves every caller in
  the same change (M-17871). A domain component with two consumers gets a
  package of its own rather than a room inside one of them (M-39550).
- **New code goes in a @yaks/* package any stack can list (M-17), effects and
  all.**
  workers/yak is a config and an entry; its other files are code moving out
  (D-456). A feature's routes, tools, store hooks and binding calls are its
  package's `./worker`, `./tools`, `./effects` and `./graph` facets, given
  bindings as options, never a pure half in a package and the rest in the
  Worker (`yaks-app`, "Where new work goes"). What the browser door (packages/web) or the browsing
  app (packages/browse) do that isn't theirs belongs in a package too, open
  source like the rest (M-37867).
- **SQL is @yaks/sql's AST**, and only SQL-facing packages know SQLite exists
  (M-39498).
- **Parts are often already built.** packages/browse/components, with its
  styles.css and components/registry.ts, tends to have the thing you're about to
  write; port it and split it to fit (`ui-building`).
- **A cycle means something lives a floor too high.** When two packages need the
  same type or helper, it moves down into a package both already depend on.
  Restating it on one side to dodge the cycle is a second shape of one thing
  (T-58961 is one still open). `deno task check:publish` refuses a cycle.

## What a package is made of

packages/draft is a good small one to copy:

- **package.json**: `name`, the family's current `version`, `description`,
  `license`, `type: module`, `exports` and `dependencies`, the one manifest
  these are written in. The `runs` map lists export subpaths by runtime, for
  example `"runs": { ".": ["browser"], "./op": ["node"] }`. pnpm installs
  the root workspace, and Deno and esbuild resolve the same package exports
  and dependencies. Add an import and its package dependency where it is used.
- **deno.json** keeps only `publish.exclude` and Deno compiler settings. It
  carries no `name` or `exports`: Deno would resolve through those too, so an
  export missing from package.json would pass locally and fail the Workers
  Build. `deno task publish` writes them in from package.json for its run.
- **Workspace membership** comes from its place: `packages/*` in the root
  package.json's `workspaces` and pnpm-workspace.yaml takes in every directory
  there with a package.json. After adding one, run `pnpm install` and
  `deno install --frozen=false` (`deno task check:types` refuses a stale
  deno.lock), and commit pnpm-lock.yaml and deno.lock.
- **README.md**, written the way `writing-documentation` describes.
- **vocab.json and vocab.ts** if it declares words (`vocabulary`).
- **Browser and Worker type programs.** `deno task check:types` checks the
  corresponding exports in `runs` and the modules they import. Include
  the browser facets `./vocab`, `./views` and `./ui` when declaring a
  package's browser exports. Platform boundaries own host APIs and pass
  capabilities to portable modules.
- **Explicit types on every export.** A published package's exported functions
  and values declare their types, return types included, because jsr refuses to
  publish an export whose type it has to infer. `deno task test` dry-runs the
  publish of each package a change touches, so it fails on one.
  JSR skips that check for a package exporting a JavaScript file, as
  @yaks/store does (`./client`), so files moved out of one can need written
  types that nothing asked for before, and a package losing its last one has
  its whole API checked.
- **Its line in packages/README.md's index.**

## Facets: where things run

The owner, verbatim (M-39540): "facets are about where things run, not when."
And: "each user can decide which part runs where without the plugins being
descriptive." So a plugin offers parts and never says where they go. A process
serves roles and imports only those roles' facets (`ROLES` in
packages/cli/host.ts):

- `graph` takes `./vocab`, `./graph` and `./tools`, though a plugin's tool code
  is imported only by the first call of one of its tools;
- `web` takes `./routes` and `./ui` (kits, UX specimens, themes and skins:
  @yaks/ui's `Contributions`);
- `effects` takes `./effects`;
- a package with `./service` brings a role of its own, named by the package.

Outside `compose`, `./cli` adds `yak` commands, `./views` draws entities in the
web UI and in `yak`'s answers, `./tui` draws them in the terminal, and `./web`
is an application's page (entry, mounting module, stylesheet) that @yaks/web,
the browser door, finds in the config and serves; @yaks/browse has one. `./mail`
is the same move for @yaks/mail: what a package makes of a letter that arrived
(`reading(options)`), asked at mail's door; @yaks/inbox has one. `./graph`'s
`plugins(host, options)` returns graph plugins, and packages/cli/README.md's
table has every facet's other exports.

A passing `yak` command serves `graph` alone, so it never pays for routes. The
other side of importing by role: an exported facet that fails to import fails
composition for every process that loads it, so a bad `./graph` breaks every
`yak` command at once. An unexported facet is simply skipped. `./vocab`,
`./views` and `./ui` run in browsers, so SQL, storage drivers and server APIs
stay out of them and out of everything they import. Start-up work is an effect
declared `start: true`, owed by a process that works the effects pool and not by
a command passing through; there is no `./boot`.

To see what a running process composed, which facets are declared, loaded and
bound, read its anatomy: `visualize_anatomy` with group facets
(`platform-visualize`).

## Turning a plugin on

`~/.yak/yak.json` is yak.sh's main stack, and `~/.yak/tracker.json` the
tracker's. yaks.app's are packages/platform/config.ts,
packages/directory/directory-config.ts and workers/yak/config.ts, deployed
rather than restarted. A plugin runs in a config once its `plugins` list names
it, as `"@yaks/x"` or `{"use": "@yaks/x", "with": {…}}`, and the server restarts.
Its tables need no step: the first process that opens the graph to write with
the plugin in its config adds them
(packages/cli/README.md, "The schema follows the vocabulary"). Every `yak`
command composes from yak.json, so an entry that fails to compose takes all of
them down together, and that has happened. Treat the edit like work on a running
patient: prove it composes first, with no server, by copying the edited file
beside a scratch graph (`yak init --config <dir>/yak.json` makes one; keep
its `"db"`) and running any command over it, `yak --config
<dir>/yak.json graph schema`. Keep a copy of the old file and a `bin/copy-db` copy of
its db, then edit it and run `yak restart`, the agent restart door. The file
is plain JSON on disk, so a
key in `with` is `{"secret": "NAME"}` and the value lives in the vault
(`secrets-and-connections`).

An entry's `words` narrow which definitions a stack takes, never what it
imports, so a Worker still bundles the package's whole `./vocab`. Where one takes
a few words of a large vocabulary, export a smaller document and name it in
workers/yak/config.ts `domains`, as `@yaks/admin/hosted-vocab` is. Move the
`nouns` of its command groups with it, or `tools/list` loses their descriptions
(workers/yak/nouns_test.ts checks this; `deno task test --own` does not run it).

Which plugins yak.sh loads is the owner's choice, and one the list leaves out
is left out on purpose. A plugin can add work to every page and every commit:
@yaks/inbox's summary is read again after nearly every commit, at about two
seconds on the web's one read thread, so with it loaded every page on
tasks.yak.sh waits behind it. When a command or a check you were asked to run
fails because its plugin isn't loaded (@yaks/inbox's `inbox list` answers "no
command called inbox"), that is the answer to report. Adding the plugin to make it pass
changes what every process on the box pays, and that is the owner's call.

## Publishing

A release publishes every listed JSR package and its workspace dependencies
at one version. Every internal import names that exact version. Deno uploads
dependencies first. An installed CLI uses packages/cli/release.json to load
plugins at the same version.

```sh
bin/release.ts plan      # list the packages in the next release
bin/release.ts 0.2.34    # write the versions, commit, land and tag
```

Run it in a linked worktree: it lands its commit the way `yak land` does, so
main moves and is pushed only under the land lock, and it tags the commit that
landed. Push the tag with `git push origin v0.2.34` to publish to JSR.

After JSR publishes the tag, run `deno task publish:npm` from that tag with
the npm registry credentials configured locally. It publishes JSR's JavaScript
and declarations under `@yaks` on npm in dependency order. Already published
versions are skipped when a release is retried. npm consumers can use
`@jsr:registry=https://npm.jsr.io` for third-party JSR dependencies.

A version can't be unpublished. CI
publishes under GitHub's identity (.github/workflows/publish.yml), which JSR
accepts only for a package that already has a page, so bin/release.ts refuses
while a package it would publish has none. A provider a person may not use is a
plugin their config names, not an import of a published package: an import puts
it in every release that publishes the importer. bin/jsr.ts writes the pages
from the repo, and mints the pages JSR lacks:

```sh
deno task jsr                              # dry run: what would change on every page
deno task jsr --apply --create             # write them, and mint the missing pages
```

Follow `secrets-and-connections` under "Registering and linking JSR packages"
for the yak.sh credential. If the session lacks access to it, hand the task to a
release agent with access to yak.sh's 1Password service account.

## Landing over someone's newer change

`yak land` refuses when a file would end up with content no commit on your
branch wrote. That almost always means your branch would quietly undo someone
else's newer change to it. `--allow-revert <paths>` (comma-separated) lets it
through, so first look at who touched the file after you branched:

```sh
git log --oneline $(git merge-base HEAD main)..main -- <path>
```

A commit there is someone's work: read it, and rebase your change onto it. The
override is for undoing your own earlier work or a change you were asked to
undo, and the commit message says which.

A change here feels finished when each moved idea has one home, its affected
tests pass in seconds, and the package's README and packages/README.md describe
it as it is. Land with `yak land`; main's CI checks cycles, slow types and web
export leaks after the push and files a bug when it fails. Nobody waits on it.

When this skill is wrong or missing something, fix it in the same change.
