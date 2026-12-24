---
name: builders-and-builds
description: >
  Use for builder definitions, prompts, output slots, model/tool generation per
  query match, builder_build, build/built reads, or builders that rebuild,
  stall, cost too much or lose outputs. Covers @yaks/builders locally and on
  yaks.app. Query syntax is query-grammar; other effects are effects-and-rules.
---

# Builders and builds

You want a model, or a piece of code, to make something for each of many things:
a sound for each `sfx`, a creature for each `/spawn` (D-341), a spell for each
spellbook (D-342). Here that's a builder: a standing instruction that, for
every match of a query, asks a tool for named outputs and keeps them as
entities. The graph says what exists; the builder says what should be made of
it, and keeps that true as the graph changes. It's how this system invents
things at run time. The owner, verbatim, on D-341: "builders are super
important and we should rely on them more and more as the package stabilizes".

It works like `make`, with one twist. Inputs are hashed, and a target is rebuilt
when what it was made from changes. But editing the recipe redoes nothing
already made: what exists is kept, and people may already be using it. Redoing
work under a new recipe is something you ask for.

packages/builders/README.md is the reference. This is the feel of using it well:
think in standing instructions, look at three before you build fifty, and treat
every take as something worth keeping.

## The shape

- `graph_schema` with `kind: "builder"` says a whole builder and its example.
  `content.body` is the `$var` template, `using` chooses the model, and
  `sending` is what else the model is sent. `doc.body` documents the builder
  and is never sent. `to` is a `tool`: `modelToolEid()`
  (@yaks/builders/model) asks a model through an ordinary @yaks/session
  transcript, and a registered code tool answers the same contract.
- Each outer binding of the query is one
  `build{builder, match, variant, for,
  key, call, stale}`, found by its
  `build_of` key (@yaks/key), which says the builder, the variant and the
  binding's entities. A bracket gathers members into the one binding (brackets
  and `$vars` are `query-grammar`'s):
  `$region .region; [$sfx .sfx, sfx.region=$region]` is one build per region.
- `$name` in the template is that variable's value in the binding; inside a
  bracket it renders as the README's `modelTool()` paragraph says.
- Each answer adds
  `built{build, slot, key, inputs, definition, call, artifact,
  current}`
  takes, keyed by build, slot and call. A replay keeps that call's takes. Each
  slot's newest successful take is `chosen{at, by, via}` by default; old takes
  and their sibling links stay queryable, and `builder_choose` with `<output>`
  picks an earlier one without spending. The server holds one choice per build
  and slot.
- `built.current` means chosen while the binding still exists and its inputs
  still match. A pending reroll with unchanged inputs keeps the choice playing;
  a late answer or a replay leaves it alone.
- A build's or an output's eid is minted, never derived from what made it, so
  it's an ordinary entity to cite and link. `buildFor` and `outputFor`
  (@yaks/builders) find one by its key.

## One builder for the job

A builder is the recipe, not the dish: one definition that builds once per row.
The vale's sound builder is `$sfx .sfx, doc.body=$description` with the template
`Generate one isolated game sound effect. … $description`
(apps/vale/data/sfx/01.json): fifty sounds, one definition, and a new `sfx` row
is built without anyone touching the builder. A builder per row, or a script
that loops a model over rows, gives up everything below.

## Code answered in place

When what you'd derive is a pure function of the binding (a tile from a chunk's
grid, a sheet from its tiles, a summary from numbers), it's a code tool, and
code is cheap: `code({name, description, revision, answer})`
(packages/builders/code.ts), handed to the process as `tools` in builders'
options (`plugins(host, here)`, `watches`, `build`). Its builds are answered in
the reconciliation that plans them, in one batch: no runner, no answer effect,
no copy of the binding, and an immediate builder's output is current in the very
write that moved its input. That's the answer to "builders are too heavy for
this": reaching for an effect or a hand-rolled cache with a version counter
instead gives up keys, citations, takes and chaining. A process that doesn't
hold the tool writes the call as before, and `code()`'s `run` answers it the
same way through a runner.

What still costs: every input write to an immediate builder re-selects the whole
query, so a builder over thousands of bindings pays for all of them on each
change.

## One build for each value

`builder.per: ["revision"]` makes one build for each distinct value of those
query variables, whichever rows hold it. A second row with the same value, or a
value that went away and came back, lands on the build already there before any
call is written. Use it for expensive work on repeated input: a compile keyed by
its source's hash. Only the named values decide whether it runs, so name
everything the answer depends on (README, "One build for each value").

## What rebuilds, and why

`build.inputs` hashes the binding's entities and variable values, including
nested collections. A changed value the query reads starts another attempt; an
unrelated change to a bound entity asks nothing. A fingerprint change adopts the
last call's frozen binding without making existing builds stale or spending.
`build.key` is an opaque attempt key shared with its outputs, and an explicit
reroll gets a fresh one. The definition has its own fingerprint:
`builder.definition`, kept on each attempt as `build.definition` and on each
output as `built.definition` (packages/builders/key.ts).

That split is the whole economy of a builder, and it pulls two ways:

- Variables are the build's input contract. Bind the properties the build uses.
  A shared catalogue's values bound into every binding make one edit there
  rebuild them all; hand reference material over through `sending.tools` when it
  should be read separately.
- Editing the template, `using`, `sending`, wiring, the tool or its revision
  never rebuilds current outputs, so tuning a prompt never silently spends on
  every row or swaps out what people already have. New bindings and changed
  inputs use the current definition.
- `.build.outdated=true` finds attempts under another definition. It's not
  `build.stale`, which means the binding vanished. Legacy definitions whose tool
  revision wasn't recorded count as outdated.
- The query text, variant name, staged and archived never enter input keys.

`builder_build` with builder <builder> leaves current outputs untouched.
`outdated` redoes selected bindings under another definition; `rebuild` redoes
every selected binding, even unchanged ones. Both combine with `only` and
`--limit`. A new definition earns its way in as a shadow before it redoes
existing work.

## Answers

A tool answers `{"outputs": [...], "cost": 0.01}`; each output is
`{slot, inputs, components, artifact?}`, citing only the inputs it used (each
becomes a `cites` edge). The components an output wears are ordinary words,
designed in `vocabulary` like any other. Every write lands as one batch, or none
of it does.

- A reference that's fixed by the design, not invented, belongs in
  `builder.wiring` rather than the prompt: the model shouldn't have to guess it.
  `{"kind": {"sounds.cry": "cry", "sounds.step": "step"}}` fills the kind's
  references to its sound outputs, overriding model values and creating an
  omitted component. The call freezes wiring; a missing source or sibling slot
  fails the build. The README's "Wiring" paragraph gives its contract.
- A tool's reference property may also name a nonedge sibling as `"$<slot>"`.
  Text keeps a `$` as written; a reference naming no sibling is refused.
- One wrong reference in a model's answer never loses the draft. A reference
  naming no sibling, nothing alive or the wrong kind is left out (the clerk's
  "unsure") and `built.unresolved` on the take says what the model wrote; a
  `cascade` reference (a vote's motion) leaves its output no components.
  `.built.unresolved` finds them. A code tool's bad sibling is still refused.
- An output wearing `edge{from, to}` and one relation is a link:
  `{"slot": "needs <item>", "inputs": [], "components": {"edge": {"from":
  "$tome", "to": "<item>"}, "needs": {"count": 2}}}`.
  It lands on the link's own eid (@yaks/edge) and carries an `output_of` key for
  its slot. One end is a nonedge sibling, and a later answer leaves it linked to
  its take as history.
- A rejected answer, including store admission, or a model turn that failed for
  good writes `failed{reason}` on the build and keeps its key, so automatic
  reconciliation does not spend twice. Changed inputs or an explicit rebuild
  starts a fresh call and clears the failure. A refusal answered to the model,
  or a request the runner retries, doesn't.
- The model adapter reads the reply of an ask that called no tools, once that
  ask completes; prose beside a tool call is the model working.
- `builder_supply` with builder, for, slot and artifact answers one binding's
  slot with an artifact you already have, spending nothing (README, "Supplying
  an existing artifact"). It works on a staged builder.

## When it runs

Its automatic doors are effects (`builder_open`, `builder_edit`,
`builder_ring`, `builder_shell_cut`), owed, retried and swept as `effects-and-rules` describes. Every
builder reconciles when it's created, when its definition is edited (query,
`to`, `immediate`, template, `using`, `sending`, wiring), when `floor` is moved,
when a wake fires on it (`wake{target}`), each time a process starts working the
effects pool (`builder_open`'s sweep, which finds new and changed bindings
without redoing current outputs), and on `builder_build`. The scheduled doors
(creation, a wake, the sweep) wait until `floor` has passed; nothing fires just
because it passed.

- `immediate: true` also reconciles when a selected entity changes, through
  `builder_dep` rows, and when a new entity starts matching.
- `staged{at, by, via}` holds it back from every automatic door. `archived` puts
  it away from all of them, `builder build` included.

## Trying it on a few

Every model call spends money, from the account's one budget on yaks.app, so a
builder starts small and gets looked at. Write it with `staged: {}`, then
sample:

    builder_build with builder <builder>, only [<id>, <id>]   # these bindings only
    builder_build with builder <builder>, limit 3             # the first three
    builder_build with builder <builder>, only [<id>], template "<prompt text>"
    builder_build with builder <builder>, limit 3, model <model>
    builder_build with builder <builder>, only [<id>], input {…}

`only` takes any id form, as every reference argument does, and refuses a name
in no binding. A partial run leaves every other build as it is. An alternate
`template`, `model`, `provider` or `input` builds a shadow variant
(`shadow:<hash>`) whose outputs no other builder selects; compare them with
`.build&.build.variant!=main`. Tune the template between runs, then remove the
mark (`staged: null`): the builder reconciles once, and a sampled binding whose
inputs are unchanged isn't asked again.

In an app's store (`workers/yak/package-tools.ts`; the store itself is `yaks-app`)
the package's contract is the connector's `store_builder_build` tool.
The published `builder_build` contract is `packages/builders/listed-tools.ts`. It takes what the box's tool does (`only`, `limit`, `rebuild`,
`outdated`, `template`, `provider`, `model`, `input`) and reaches the store's
`/call` runner as the caller, after checking they may edit the app; `builder_choose`
and `builder_supply` sit beside it. The box's `builder_build` accepts `space`,
`app` and `as` to reach the same hosted tool. For example, call `builder_build`
with `builder`, `space`, `app`, `as` and `limit: 3`; omitting hosted selection
builds locally. Its CLI mirror is
`yak builder build <id> --as <account> --space <space> --app <app> --limit 3`.

## Chaining

A downstream builder selects what an upstream one made with
`.built.current=true`, so it gathers the chosen take while a reroll with
unchanged inputs is pending. Shadows are never selected. Bind the upstream
properties the downstream build uses, such as `built.artifact=$artifact` or
`doc.body=$description`: choosing another take changes the binding and flows
down by itself.

## Reading what was built

- `.build.for=X` is the builds made for X, the first entity of each binding.
- `.built.build.build.for=X&.built.current=true` is what X has now:
  `built.build` reaches the build, and `build.for` is read there. Add
  `.built.build.build.variant=main` to leave shadows out.
- `.fields` brings what an output points at in the same answer. The vale's sound
  catalogue is one subscription (apps/vale/samples.ts `SOUNDS`):
  `.built.current=true&.built.artifact&.built.build.build.variant=main&.fields=built.build.build.for.sfx.name,built.artifact.artifact.address,…`.
- `build.match` is the binding as JSON, read whole; nothing filters on it.

## Cost

Each call a model builder makes opens one session, reused when that call is
replayed, and `build.cost` sums what its calls spent, computed and never stored.
The model reads every id in its binding as a short handle (`@1`, `@2`,
packages/builders/handles.ts) and answers through them, so a bracket over many
rows costs its words, not its eids. A platform model's reply stops at 4,096
tokens, reasoning included, unless `sending.tokens` says more: an answer over
many rows needs it, and an ask that ran out before writing fails its build.
On yaks.app a builder spends the account's one budget (M-42105) through the
store's session runner (workers/yak/builders.ts, models.ts), which is why only
app editors may write one (plugins/yaks-app/public/docs/models.md, "Build from stored
rows"). A sample's cost times the rows the query matches is what letting it
loose will cost.

## When something is wrong

- `graph_query` with q `.build.builder=<builder>&*`: each build's key, call and
  whether it's stale; `.call.source=<build>&*` its calls, and the session a
  model call opened.
- Rebuilding everything: something bound changed for every build, a shared
  entity in the binding. A definition edit alone never does it; only changed
  bound values or an explicit redo.
- Never building: a future `floor`, `staged`, `archived`, a builder that isn't
  `immediate` waiting for a door, or a missing tool.
- `effect_check` shows failed and overdue builder effects.

When this skill is wrong or missing something, fix it in the same change.

## Shipping code a browser imports

The toolkit catalog reads browser exports from each package's `runs` map
in `package.json`, for example `"runs": { "./controls": ["browser"] }`. List
CSS and other runtime assets in `resources` globs such as `"hud/*.css"`. The
browser exports and their imported source files travel with each compiler job
(`packages/esbuild/README.md`, "Toolkit packages"). Land the package and its
consumer together. The next main Worker release carries that catalog
asynchronously; landing does not wait for it. An app that needs the new catalog
can deploy once `https://yaks.app/_compiler/packages.json` contains the
package's generated `package.json` exports and resources; record that deployment
as follow-up work if the catalog is not live yet. The compiler container needs
no separate rebuild for a toolkit source change. See `yaks-app` for platform
rollout and `apps/<app>/README.md` for the app's deploy command.
