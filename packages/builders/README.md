# @yaks/builders

Build query-selected graph inputs into stable, named output entities. A builder
runs a registered tool once for each binding of its query, keeps every output it
has made, and runs the tool again when the inputs change. The tool returns named
outputs through one contract, whether it is code, a model session or a person's
own agent.

## Terms

An [entity](../graph/README.md#data-model), a component and a bundle are
@yaks/graph's, and so is a
[binding](../graph/README.md#rules-over-more-than-one-entity): one match of a
query. A [tool](../tools/README.md) and a call are @yaks/tools'.

- A **builder** is a definition: a query, and the tool to run for each binding
  it selects.
- A **build** is the record of one builder for one binding. It stays the same
  entity however often it runs.
- An **answer** is what the tool gives back for one call: a list of outputs.
- A **slot** is the name of one output within a build, such as `main`.
- A **take** is one output entity kept for a slot. Takes accumulate; none is
  overwritten.
- The **chosen** take is the one in use, one per build and slot. A take is
  **current** when it is chosen and its inputs still match.
- A build is **stale** when its binding no longer matches, and **outdated** when
  it was made under a different definition of its builder.

## Install

```sh
deno add jsr:@yaks/builders
```

## A complete example

This builder doubles each number. Its tool is a
[code tool](#code-answered-in-place), so the output is written by the same write
that changes the input. The store is SQLite, given `derived()` so it computes
`built.current`; a graph in memory (@yaks/ram) is given `computed()` instead.

```ts
import { graph } from '@yaks/graph'
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { effects } from '@yaks/effects'
import { docDoc, docs } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { artifactDoc } from '@yaks/blob/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { modelDoc } from '@yaks/model'
import { wakeDoc } from '@yaks/wake'
import { sessionDerived, sessionDoc, sessions } from '@yaks/session'
import { toolsDoc } from '@yaks/tools/vocab'
import { toolEid } from '@yaks/tools'
import { builderDoc, code } from '@yaks/builders'
import { plugins } from '@yaks/builders/graph'
import { watches } from '@yaks/builders/effects'
import { derived } from '@yaks/builders/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([
  docDoc,
  edgeDoc,
  keyDoc,
  artifactDoc,
  modelDoc,
  wakeDoc,
  kernelDoc,
  sessionDoc,
  toolsDoc,
  builderDoc,
], [edgeKeywords, keyKeywords, kernelKeywords])

let twice = code({
  name: 'twice',
  description: 'Double the number a source holds',
  revision: '1',
  answer: ({ binding }) => ({
    outputs: [{
      slot: 'main',
      inputs: [binding.entities[0]],
      components: { doc: { body: String(Number(binding.vars.n) * 2) } },
    }],
  }),
})

let here = { vocab, tools: [twice] }
let fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
let sql = open(':memory:')
let g = graph({
  storage: storage(sql, vocab, {
    derived: { ...sessionDerived(vocab), ...derived(vocab) },
  }),
  vocab,
  plugins: [
    ...plugins(null, here),
    fx,
    docs(),
    edges(vocab),
    keys(vocab),
    sessions(),
  ],
})
fx.handle(watches(here))
await g.install()

await g.apply([{
  entity: { eid: 'doubler' },
  builder: {
    query: '.doc.title=Number, doc.body=$n',
    to: toolEid('twice'),
    immediate: true,
  },
}])
await g.apply([
  { entity: { eid: 'n1' }, doc: { title: 'Number', body: '21' } },
])
let current = async () =>
  (await g.read('.built.current=true&*')).map((b) => b.doc)
equal(await current(), [{ body: '42' }])

await g.apply([{ entity: { eid: 'n1' }, doc: { body: '5' } }])
equal(await current(), [{ body: '10' }])
equal((await g.read('.build')).length, 1)
equal((await g.read('.built')).length, 2) // the first take is kept
sql.close()
```

The examples below use `shop()` from [`testing.ts`](./testing.ts), which sets up
that graph, with `ids.builder` as the builder's eid and a tool runner.

## Builders, builds and takes

- `builder{query,to,immediate,per,floor,wiring}` is the definition. `to`
  references a `tool` entity. `immediate` reconciles selected changes in their
  write transaction; `floor` is the earliest scheduled reconciliation.
  `content.body` is an optional `$var` template; `using{provider,model,effort}`
  chooses model details. `doc.body` is documentation.
- `build{builder,match,variant,for,key,inputs,definition,call,stale}` is one
  instance per outer entity-ID tuple (or per value, with `per`) and variant.
  `match` stores that tuple as JSON; `for` names the entity it was built for,
  the first the tuple holds, as a reference a query can follow: `.build.for=X`
  is X's builds, and `.built.build.build.for=X&.built.current=true` what was
  built for X now. Nested bracket collections change the key but keep the build.
  A vanished binding marks its build stale and retains its outputs; a returning
  binding reuses the same build. An answer that lands after its binding vanished
  is kept too, so a binding returning under the same key has it without asking
  again.
- `built{build,slot,key,inputs,definition,call,artifact?}` is one retained take
  of a named slot. `chosen{at,by,via}` marks the take in use, one per
  build/slot. The newest successful answer is chosen by default. `built.current`
  means chosen, the binding still exists and its inputs still match; a pending
  reroll with unchanged inputs keeps the chosen take current. Readers selecting
  `.built.current=true` need no separate take selection. Shadows remain separate
  variants, never downstream inputs.
- Builds and takes keep minted eids, free to cite and link. `build_of` holds
  `<builder>/<variant>/<match>`. A take's `output_of` holds
  `<build>/<slot>/<call>`: replay finds that call's takes, a new call adds new
  ones. `outputFor(graph, build, slot)` finds the chosen take;
  `outputFor(graph, build, slot, call)` finds that call's take by its key.

## One build for each value

A builder normally makes one build for each outer binding, so two rows holding
the same text are two builds, and a row changed and changed back runs its tool
each time. `builder.per` lists query variables, without the `$`, and makes one
build for each distinct set of their values instead. The check happens while the
build is planned, before any call is written: a value that has a build is not
asked for again, whichever row holds it now and however long it was away.

```ts
import { code } from '@yaks/builders'
import { toolEid } from '@yaks/tools'
import { equal } from '@yaks/testing'
import { ids, shop } from './testing.ts'

let asked: unknown[] = []
let shout = code({
  name: 'shout',
  description: 'Say it louder',
  answer: ({ binding }) => {
    asked.push(binding.vars.text)
    return { outputs: [] }
  },
})
let { g } = await shop({ tools: [shout] })
let say = (eid: string, body: string) =>
  g.apply([{ entity: { eid }, doc: { title: 'Line', body } }])
await say('a', 'hello')
await g.apply([{
  entity: { eid: ids.builder },
  builder: {
    query: '.doc.title=Line, doc.body=$text',
    to: toolEid('shout'),
    immediate: true,
    per: ['text'],
  },
}])
await say('b', 'hello') // another row, the same value
await say('a', 'goodbye')
await say('a', 'hello') // changed back
equal(asked, ['hello', 'goodbye'])
```

Only the values `per` names decide whether a build runs. The call still freezes
the whole binding, the first found to hold them, so name in `per` everything the
tool's answer depends on: a hash of the source, or the source itself. `match`
holds the values as JSON, and `build.for` names the row the build was first
asked for. A failed build stays failed for every row holding its values until
`builder build --rebuild`. A name the query does not bind is refused.

## Choosing a take

```sh
yak builder choose <output>
```

Choosing spends nothing and does not affect other slots. The choice is
server-owned and every host enforces one choice per build/slot. All takes are
queryable with `.built.build=<build>&*`; add `.chosen` for the choice. A late
answer is retained but does not steal the current choice. Replaying an answer
also leaves the person's choice alone. A full answer with an omitted slot clears
that slot's choice, never its historical takes or links.

`choose(graph, output, actor)` does the same from code, and
`outputFor(graph, build, slot)` reads the chosen take:

```ts
import { toolEid } from '@yaks/tools'
import { buildFor, choose, code, outputFor } from '@yaks/builders'
import { build } from '@yaks/builders/tools'
import { equal } from '@yaks/testing'
import { ids, shop } from './testing.ts'

let made = 0
let numbered = code({
  name: 'numbered',
  description: 'Name the attempt',
  answer: () => ({
    outputs: [{
      slot: 'main',
      inputs: [],
      components: { doc: { body: `take ${++made}` } },
    }],
  }),
})
let { g, vocab } = await shop({ tools: [numbered] })
await g.apply([
  { entity: { eid: 'a' }, doc: { title: 'Source' } },
  {
    entity: { eid: ids.builder },
    builder: {
      query: '.doc.title=Source',
      to: toolEid('numbered'),
      immediate: true,
    },
  },
])
let run = (await buildFor(g, ids.builder, ['a']))!
let body = async () => {
  let [take] = await g.get([(await outputFor(g, run))!])
  return (take.doc as { body: string }).body
}
let first = (await outputFor(g, run))!

await build(
  g,
  vocab,
  { builder: ids.builder, rebuild: true },
  null,
  { tools: [numbered] },
)
equal(await body(), 'take 2')

await choose(g, first, null)
equal(await body(), 'take 1')
```

## When a build runs again

A changed key writes a fresh `call{to,source,args}` with `source` set to the
build and `args` containing the frozen binding tree, key, template, using and
wiring. `build.inputs` fingerprints the binding's entities and variable values,
including nested collections; changes the query does not read leave it alone.
`build.key` is an opaque attempt key shared with its outputs: a deliberate
reroll gets a fresh one, even with identical inputs. Definition edits never
invalidate current outputs.

`builder.definition` fingerprints the template, effective using, wiring, tool
and its revision, and a shell job's command, setup, files, bounds, and the
sandbox image its host names. `build.definition` and `built.definition` keep the
fingerprint used by the attempt and output. `.build.outdated=true` finds
attempts made under a different definition;
`.built.build.build.outdated=true&.built.current=true` finds their current
outputs. `build.stale` still means a vanished binding. Legacy attempt keys and
outputs stay untouched. The last call's frozen binding is adopted as the input
fingerprint without a call; existing builds are never marked stale by a change
to fingerprint computation. A legacy definition whose historical tool revision
was not recorded is unknown (null), and counts as outdated.

Immediate builders keep `builder_dep{builder,source}` rows. A `component:name`
source names a component their query reads, including nested collections; an
`entity:eid` source names a selected input whose query values enter the key. The
effect pool records every component moved on an entity in `effect.touched`, so
one graph batch looks up only the matching dependencies. Definition edits
refresh the rows, and a compare-and-set version prevents an older reconciliation
from erasing newer dependencies.

A session never asks a cut-off model request again (it first collects the saved
or provider-held result where there is one). The build asks for the same work
instead, in a new call under the same key, waiting on a `wake` that starts at a
minute and doubles to an hour (`AGAIN`):

- A restart or deploy that cut the request before it was sent (the ask has no
  `submitted{at}`) bought nothing, so it uses up none of the build's tries. The
  build fails after `CUTS` (30) of those, about a day of waits.
- Any other interruption, including a restart after the send, uses up one try:
  the build fails when the `ASKS`th (5th) such call is cut off. The provider may
  have been paid for the lost answer; a second generation costs less than a
  failed build.

A shell job's run that a restart or deploy cuts off is asked again the same way:
under the same key, in a new call after the same waits (`AGAIN`), and its
process is found by receipt, so a run that had started resumes that process
rather than starting a second one. A cut before the process started bought
nothing and counts toward `CUTS`; a cut after it counts toward `ASKS`, as a
model request that was sent does. A newer revision of the build stops the
processes its older attempts left running, and an older attempt whose process
starts after that stops it itself. A job ended by a signal, or with no exit code
the workspace can learn, is `Halted`: once its build has moved on it reports
nothing, whether a newer attempt stopped it or it crashed. Any other failure
reports unless it is a refusal, such as a timeout or the job's own nonzero exit.

A shell job whose host has no workspace free (`Busy`) keeps its call and asks
again after a wait that doubles. The build fails with the host's words once the
call has waited `PATIENCE` (30 minutes), and that failure is reported. The waits
before it report nothing.

A model turn that ends any other way without an answer fails its build at once,
and `failed{reason}` says why in the session's own words: a refusal's code and
message (`limit: What is left of the budget…`), or the error that was thrown.

A late answer cannot fail a newer call.

## Building on demand

`builder build <builder>` reconciles now, independent of `floor`. Without a redo
flag, a current output is never touched: only new bindings or changed inputs
build. `--outdated` additionally redoes bindings made under an older (or
unknown) definition. `--rebuild` redoes every selected binding, including
unchanged ones. Both combine with `--only` and `--limit`:

```sh
yak builder build <builder> --outdated --limit 3
yak builder build <builder> --rebuild --only <id>
```

`builder_build` also accepts `space`, `app` and `as` for a hosted app. It sends
the same arguments to that account's yaks.app connector, where the selected
store resolves the builder and binding references. For example, pass
`{ "builder": "recipe-notes", "space": "cookbook", "app": "recipes", "limit": 3 }`.
The CLI mirror is
`yak builder build recipe-notes --space cookbook --app recipes --limit 3`.

An alternate model, provider, template or native input creates a shadow variant.
Unchanged inputs create no call unless a redo flag selects them.
`--input @input.json` merges the object into `sending.input` for that shadow
run, without editing the builder. A scheduled wake checks the builder again. A
configured `rest` advances `floor` after a call starts. Opening or moving a
builder to a future `floor` records a wake for that instant when `@yaks/wake` is
installed; its clock makes the builder eligible without a restart scan.

`builder build <builder> --only <id…>` builds only the bindings whose outer
entities are named (any id form, as in every write), and `--limit <n>` builds
the first n; together, the first n of those named. A partial run leaves every
other build as it is and never marks one stale. It combines with an alternate
model or template, so a new prompt is tried on a few rows as a shadow while the
main outputs stay what readers select. A name in no binding is refused.

A **staged** builder, one carrying the `staged{at,by,via}` mark, is being tried
before it builds everything: creating it, editing it, a wake and a change to its
inputs all leave it alone, and only `builder build` builds it, usually with
`--only` or `--limit`. Removing the mark is the commit: the builder reconciles
once, as when it was created, and a sampled binding whose inputs are unchanged
is not asked again, so only the rest are. Nothing about staging enters a build's
key.

A builder carrying @yaks/kernel's `archived{at,by,via}` mark is put away, and no
door builds it: `builder build` refuses, saying it is archived, and neither a
change to its inputs nor a wake reconciles it. Removing the mark restores every
door; nothing builds at that moment, so an immediate builder catches up on its
next input change or `builder build`.

`build(graph, vocab, ask, actor, options)` of `@yaks/builders/tools` is the same
reconciliation from code, and answers the builds it planned:

```ts
import { toolEid } from '@yaks/tools'
import { code } from '@yaks/builders'
import { build } from '@yaks/builders/tools'
import { equal } from '@yaks/testing'
import { ids, shop } from './testing.ts'

let echo = code({
  name: 'echo',
  description: 'Say the source',
  answer: ({ binding }) => ({
    outputs: [{
      slot: 'main',
      inputs: [binding.entities[0]],
      components: { doc: { body: 'made' } },
    }],
  }),
})
let { g, vocab } = await shop({ tools: [echo] })
await g.apply([
  { entity: { eid: 'a' }, doc: { title: 'Source' } },
  { entity: { eid: 'b' }, doc: { title: 'Source' } },
  {
    entity: { eid: ids.builder },
    builder: {
      query: '.doc.title=Source',
      to: toolEid('echo'),
      immediate: true,
    },
    staged: {},
  },
])
equal((await g.read('.built')).length, 0) // staged: nothing builds by itself

let planned = await build(
  g,
  vocab,
  { builder: ids.builder, only: ['a'] },
  null,
  { tools: [echo] },
)
equal(planned.length, 1)
equal((await g.read('.built')).length, 1)

await g.apply([{ entity: { eid: ids.builder }, staged: null }])
equal((await g.read('.built')).length, 2)
```

## A tool's answer

A tool answers a bundle carrying `output{source,value}`. The source is the call
id; the value has one shape:

```json
{
  "outputs": [
    {
      "slot": "main",
      "inputs": ["source-eid"],
      "components": { "doc": { "body": "Made from the source" } },
      "artifact": "optional-artifact-eid"
    }
  ]
}
```

A tool that spent money producing its answer says so beside `outputs`, as
`"cost": 0.012` in dollars; the call stores it as
`cost{dollars, reported:
true}` (@yaks/model), whatever becomes of the build.
The model adapter keeps only the outputs of a model's answer: what its session
spent is its entries'. `build.cost` is computed, never stored: every call the
build made, each call's own `cost` and the entries of the session the model tool
opened for it, summed. It is read only where a query names it
(`.fields=build.cost`), since it walks whole transcripts.

`built.current`, `build.outdated` and `build.cost` are each written twice in
`@yaks/builders/vocab`: `derived()` is their SQL, and `computed()` their reads
for a graph in memory.

Each output lists only the selected input entities it used. **Wiring** is the
builder definition's mapping from an output slot's reference properties to
sibling output slots. For a creature and its two sounds:

```json
{
  "builder": {
    "wiring": {
      "kind": { "sounds.cry": "cry", "sounds.step": "step" }
    }
  }
}
```

The tool supplies `kind`, `cry` and `step`, leaving `kind`'s `sounds` to the
builder. Wiring creates an omitted component and overrides tool-supplied
property values with sibling output ids before store admission. Every source
slot and sibling slot must be present in that answer; each property must be a
writable reference, and a sibling target must be a nonedge output. The call
freezes wiring so an in-flight answer keeps the definition it was asked under.
Editing wiring marks existing builds outdated without rebuilding them.

A tool may also name a nonedge sibling in a reference property as `"$<slot>"`,
which becomes that output's id; a `$` naming no sibling is refused, and text
properties keep what they say.

For example, a code tool makes a creature and its sound, and the builder's
wiring points the creature at the sound:

```ts
import { toolEid } from '@yaks/tools'
import { code } from '@yaks/builders'
import { equal } from '@yaks/testing'
import { ids, shop } from './testing.ts'

let creature = code({
  name: 'creature',
  description: 'Make a creature and its cry',
  answer: () => ({
    outputs: [
      { slot: 'kind', inputs: [], components: { doc: { title: 'Owl' } } },
      { slot: 'cry', inputs: [], components: { doc: { title: 'Hoot' } } },
    ],
  }),
})
let sounds = {
  $defs: {
    sounds: {
      component: true,
      type: 'object',
      properties: { cry: { type: 'string', ref: 'entity', death: 'detach' } },
    },
  },
} as const
let { g } = await shop({ tools: [creature] }, [sounds])
await g.apply([{
  entity: { eid: ids.builder },
  builder: {
    query: '',
    to: toolEid('creature'),
    immediate: true,
    wiring: { kind: { 'sounds.cry': 'cry' } },
  },
}])

let takes = await g.read('.built.current=true&*')
let take = (title: string) =>
  takes.find((b) => (b.doc as { title: string }).title == title)!
equal(take('Owl').sounds, { cry: take('Hoot').entity.eid })
```

The package validates writable components, the artifact reference and citations
before writing all outputs as one graph batch. `cites` edges record each
output's used inputs. The artifact's `artifact{address,media_type,size}` holds
byte metadata; `built.artifact` only points to it.

A model names a wrong thing now and then, so one bad reference in its answer
never costs the rest. A reference that names no sibling, nothing alive, or an
entity without the kind its property takes is left out of that output, as if the
model had left it unsaid, and the take records what it said in
`built.unresolved` (`{"vote.motion": "$motion 3"}`). A reference that owns its
output (`death: cascade`, as a vote is its motion's) leaves that output no
components, and a sibling naming it is checked again. Wired references and a
link's ends are not checked this way, and a code tool's reference to no sibling
is still refused: there it is a bug.

A rejected answer, including a store admission refusal, writes `failed{reason}`
on its build and retains the attempt key. No output from that answer is stored;
prior chosen takes remain available. Automatic reconciliation does not spend
again on the same work. An explicit rebuild or changed inputs starts a fresh
call and clears the failure. A store refusal ends the answer effect after
recording the failure; unexpected errors also reach the host's effect reporter.

A code tool that is refused, throws or is cut off answers no outputs, so its
build fails the same way, with the fault's words as the reason. A cut-off shell
or model call is asked again instead, as described above.

An output wearing `edge{from,to}` and one relation beside it is a link:

```json
{
  "slot": "needs item-eid",
  "inputs": [],
  "components": {
    "edge": { "from": "$tome", "to": "item-eid" },
    "needs": { "count": 2 }
  }
}
```

A link is identified by its ends and relation (@yaks/edge), so it lands on that
derived id and carries an `output_of` key; its slot names it in its answer like
any output's. One of its ends must be a nonedge sibling output, which makes the
link this take's alone. An answer that omits a link leaves it as history, not
chosen. `.built.build=<build>&.references` reads every take's links; add
`.built.current=true` to read chosen links only.

## Code answered in place

A **code tool** is one whose answer is a pure function of what its call asks:
the frozen binding, template, using and wiring, and nothing else it reads or
writes. `code({name, description, revision, answer})` makes one from that
function. A process that holds it in `tools` answers it **in place**: the
reconciliation that plans a build calls `answer` and writes the build, its call
and its outputs in the same batch. There is no runner claim, no `result` or
`output` record, no answer effect, and the call keeps every argument but the
binding, which is the build's own inputs. An immediate builder's outputs are
then current in the very write that changed its inputs. The tool's row is
written where it is missing or says another revision, so no runner is needed.

[The complete example](#a-complete-example) is one. A host passes the tool to
both halves:

```ts ignore
// The two lines of the complete example that hold the tool.
let g = graph({ storage, vocab, plugins: [...plugins(host, here), ...] })
fx.handle(watches(here))
```

`plugins(host, here)` answers in place where an input write reconciles an
immediate builder, `watches` and `effects` where a door or a wake does, and
`build` takes the same options. An answer that throws or breaks the contract
writes the build's `failed{reason}` under its attempt key, as a refused answer
does, and `report` in the same options hears it, unless it was a refusal. A
process without the tool writes the call as ever; `code()`'s `run` is the same
answer, so a runner holding the tool makes the same outputs. Without a `report`
in the options, the host's reporter hears it.

An immediate builder whose stored query no longer reads (it names a word a
release took away) fails only its own work: the write that woke it commits, and
`report` hears the builder's eid and the refusal once per query in the process.

Per output, a code tool answered by a runner writes about 11 entities in three
transactions after the plan (the claim; the output, result and execution; the
take, its key and citations). Answered in place it writes six, all in the
reconciliation's one batch: the build, its key, its call, the take, its key and
a citation per input.

## Model builders

`modelTool()` is an internal registered tool for model builders. It renders
`content.body` from the frozen binding (`$name` is a variable's value, or its
distinct values inside a bracket; the variable a bracket binds its members to,
`$p` in `[$p .note, doc.body=$body]`, says every member as a JSON list of the
variables it binds, one member a line, so a member's values stay together).
Every id the binding holds, its entities and the references its variables read,
is shown to the model as a short handle (`@1`, `@2`, …) numbered in the
binding's order, and every string of its answer that is a handle is read back as
the id: an eid is some twenty tokens, so in a prompt over many rows the ids were
most of what was sent, and what a small model copied wrong (`handles.ts`). A
variable the template says whose value is an image artifact is also sent as that
image, labeled with its handle, ahead of the prompt as an
`attachment{artifact, audience: 'model'}` entry: a query reading
`.built.artifact=$sheet` and a template saying "keep to the character sheet
$sheet" sends the sheet's pixels. It opens an ordinary @yaks/session transcript
with `using`, and adapts that transcript's reply to the same output value.
Replaying a call reuses its existing session. The reply is the output of an ask
that called no tools: prose beside a tool call is the model at work. It is read
once its ask's `attempt` completes, since a streamed reply is written as it
arrives. A session that fails for good records failure while keeping its attempt
key, so automatic reconciliation does not spend again. A tool's refusal answered
to the model and a request the runner retries do not fail the build.
`sending.tools` names the tools the session is offered (@yaks/session), so a
builder's model reads and writes the graph through exactly the tools its builder
names. `builder.to` points at `modelToolEid()` for this adapter. The tool runner
records the call and result; builders does not run a model itself.

`render(template, binding)` fills a template from a binding, and `handles` is
the numbering the model is shown:

```ts
import { handles, render } from '@yaks/builders/model'
import { equal } from '@yaks/testing'

let binding = { entities: ['a1'], vars: { name: 'Owl', of: 'a1' } }
equal(render('Draw $name for $$5.', binding), 'Draw Owl for $5.')
let { short, long } = handles(binding)
equal([short.get('a1'), long.get('@1')], ['@1', 'a1'])
```

## Shell jobs

A builder whose tool is `builder_shell` runs a **shell job**: a command in its
host's workspace, in place of a model. Its `shell_job` component (vocab.json)
says what runs: `command`, and optionally `setup` (run under `set -e`, once for
each distinct text in a workspace), `files` (each value a template filled from
the binding and written into the job directory), `timeout` (seconds: 60 by
default, 240 at most) and `bytes` (the largest `outputs.json`: 1 MiB by default,
8 MiB at most). The guide for app builders is
[Shell jobs](https://yaks.app/docs/code#shell-jobs).

The command's `outputs.json` answers the build the way a tool's answer does (see
A tool's answer above). A job that fails writes `failed{reason}` on its build.
For a command that failed, the reason is its exit code or its timeout, then the
last lines it printed.

## Workflows

A workflow is builders reading each other's outputs. Each step is an `immediate`
builder whose query reads the current takes of the steps before it
(`.built.slot=script, built.current=true`), so it builds as soon as they exist
and steps that read nothing of each other build side by side. An
`edge{from, to}` + `requires{}` (@yaks/task) from a step to each step it reads
records the shape.

A step's outer patterns say how often it runs: `$l .line` builds once per line,
and the lines build side by side. A bracket gathers rows into the one build: a
video's step with `[$x .voicing.video=$v]` is posted every voicing, and builds
again as each arrives. A step that needs the whole set at once also says that
nothing is missing, with a none collection (@yaks/query):
`![$l .line.video=$v;
![$x .voicing.line=$l]]` holds only once no line of the
video is without a voicing, so the step builds once, when the last line is
voiced. Outputs a code tool answers in place reconcile the immediate builders
that read them in the same write, so a chain of code steps runs to its end
there, up to 16 steps.

`workflow(rows)` turns builders and those edges into stages: the steps requiring
none first, then each step once every step it requires is in an earlier stage. A
loop of requirements is drawn as a last stage. A chain needs no depth of its
own: a runner writes each answer as a request of its own (@yaks/tools), so an
effect pool's generation bound starts again at each step.

On a yak stack a step's tool is any tool a plugin registers, a `code()` tool
included. A tool's row is written when something first calls it, so a builder
that names one nothing has called yet writes that row as it opens, through the
host's runner.

```ts
import { workflow } from '@yaks/builders/workflow'
import { equal } from '@yaks/testing'

let step = (eid: string, title: string) => ({
  entity: { eid },
  doc: { title },
  builder: {},
})
let stages = workflow([
  step('v', 'Voice'),
  step('s', 'Script'),
  { entity: { eid: 'e1' }, edge: { from: 'v', to: 's' }, requires: {} },
])
equal(stages.map((stage) => stage.map((s) => s.title)), [['Script'], ['Voice']])
```

## Agent steps

A step can be done by a person's own agent, such as Claude Code connected over
MCP on their own subscription: a builder whose tool is `builder_agent`
(`agentToolEid()` in `@yaks/builders/agent`). Its call writes an `agent_step`
task, `task{} doc{title, body} agent_step{call}`, whose body is the builder's
rendered `content.body` and the binding's input ids, and the call is answered
later, as a model's is. `step_list` lists the open steps their build still asks
for, each with its binding, and `failed` where the last answer was refused.
`step_answer` checks the output contract, then writes the call's
`output{source, value}`; `builder_answer` writes the outputs and marks the step
`completed`. A changed binding writes a new step and cancels the old one. The
host composes @yaks/task for `task`. Nothing in an agent step spends.

`waiting(graph)` is the list `step_list` answers, and
`reply(graph, vocab, { step, outputs }, actor)` is `step_answer`:

```ts
import { line } from '@yaks/query'
import { taskDoc } from '@yaks/task/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { pick } from '@yaks/vocab'
import { agentTool, agentToolEid } from '@yaks/builders'
import { reply, waiting } from '@yaks/builders/agent'
import { equal } from '@yaks/testing'
import { ids, shop } from './testing.ts'

let tasks = [taskDoc, pick(kernelDoc, ['cancelled', 'decided'], 'task-marks')]
let { g, vocab, runner } = await shop({}, tasks, [agentTool()])
await g.apply([
  { entity: { eid: 'a' }, doc: { title: 'Source', body: 'a storm' } },
  {
    entity: { eid: ids.builder },
    doc: { title: 'Write the script' },
    content: { body: 'Write a script about $about.' },
    builder: {
      query: '.doc.title=Source, doc.body=$about',
      to: agentToolEid(),
      immediate: true,
    },
  },
])
for (let call of await g.read(line`.call.to=${agentToolEid()}&*`)) {
  await runner.due(call.entity.eid)
}

let [step] = await waiting(g)
equal(step.instructions.includes('Write a script about a storm.'), true)
let outputs = [{
  slot: 'script',
  inputs: ['a'],
  components: { doc: { body: 'Night.' } },
}]
await reply(g, vocab, { step: step.step, outputs }, null)
equal(await waiting(g), [])
```

## Supplying an existing artifact

`builder supply <builder> <for> <slot> <artifact>` answers one outer binding
without calling its tool or spending money. `for` names the binding's first
entity, and must identify exactly one binding. Supply works on staged builders,
not archived ones. Build and output ids are found through their `build_of` and
`output_of` take keys. Each supply adds a take and chooses it; earlier supplied
artifacts remain linked to the same binding.

`builder_supply` takes the same arguments as named fields. Optional `args` keeps
provenance (the original prompt, model, loudness audit) beside the frozen
binding on the completed call. Other slots are left alone. Reconciliation asks
nothing until the binding's own inputs change. The package's
`supply(graph, vocab, ask, actor)` function serves hosted stores too; yaks.app
exposes it through the editor-only `builder_supply` tool.

```ts
import { toolEid } from '@yaks/tools'
import { code, supply } from '@yaks/builders'
import { equal } from '@yaks/testing'
import { ids, shop } from './testing.ts'

let paint = code({
  name: 'paint',
  description: 'Paint the source',
  answer: () => ({ outputs: [] }),
})
let { g, vocab } = await shop({}, [], [paint])
await g.apply([
  { entity: { eid: 'a' }, doc: { title: 'Source' } },
  {
    entity: { eid: 'art' },
    artifact: { address: 'blob:1', media_type: 'image/png', size: 3 },
  },
  {
    entity: { eid: ids.builder },
    builder: { query: '.doc.title=Source', to: toolEid(paint.name) },
    staged: {},
  },
])
await supply(
  g,
  vocab,
  { builder: ids.builder, for: 'a', slot: 'main', artifact: 'art' },
  null,
)
let [take] = await g.read('.built.current=true&*')
equal((take.built as { artifact: string }).artifact, 'art')
```

## Output a caller withholds

A `builder_build` or `builder_supply` call carrying `withholds{outputs, why}`
(@yaks/model) starts no model that makes one of those outputs. A build whose
model is known to make one is refused with `why`. Otherwise the mark goes on the
build's call and its model session, where the provider's listing decides, and on
the calls of the immediate builders its outputs set off.

## Exports

| Import                    | What it exports                                                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/builders`          | `builderDoc`, `key`, `buildFor`, `outputFor`, `selected`, `reconcile`, `code`, `supply`, `choose`, `modelTool`, `agentTool` and their relatives |
| `@yaks/builders/vocab`    | the schema, `builderDoc`, and `derived`, the SQL of `build.cost`, `build.outdated` and `built.current`                                          |
| `@yaks/builders/graph`    | `plugins(host, here)`: output choice and transactional immediate-builder reconciliation                                                         |
| `@yaks/builders/effects`  | `watches` and `effects`, the work done after a commit                                                                                           |
| `@yaks/builders/model`    | `modelTool`, `modelToolEid`, `render` and `handles`                                                                                             |
| `@yaks/builders/agent`    | `agentTool`, `agentToolEid`, `waiting` and `reply`                                                                                              |
| `@yaks/builders/tools`    | the `builder build` and `builder supply` tools' runs, and `build`                                                                               |
| `@yaks/builders/cli`      | what the `yak` command line needs for those tools                                                                                               |
| `@yaks/builders/workflow` | `workflow`, a workflow's steps in stages                                                                                                        |

`@yaks/builders/listed-vocab` and `@yaks/builders/listed-tools` declare and run
the builder tools as a connector directory still lists them, over a `Reach` the
host lends. They go at the next listing.

## Limits

Compose @yaks/kernel, @yaks/tools, @yaks/edge, @yaks/key, @yaks/session,
@yaks/blob, @yaks/model and @yaks/wake vocabulary where the model adapter runs.
Storage must implement `Tx.bindings` so bracket collections and outer bindings
have one meaning; [@yaks/sqlite](../sqlite/README.md) and
[@yaks/ram](../ram/README.md) both do. RAM does not compute `built.current`, so
a query that names it needs SQLite. The package runs no model itself: a model
builder opens an [@yaks/session](../session/README.md) transcript, and the tool
runner ([@yaks/tools](../tools/README.md)) records its call and result.
