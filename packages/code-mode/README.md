# @yaks/code-mode

Runs a short JS/TS script with the tools of a
[registry](../tools/README.md#tool-registry) in scope, so a model can call
several tools, filter their answers and return only what it needs.

## Terms

- A **script** is the body of an async function, with `tools` and `results` in
  scope.
- The **evaluator** runs a script in isolation (`Evaluate`). The **host**, the
  program calling `execute()`, supplies it.
- The **bridge** is how a running script reaches its host: each
  `tools[set][name](args)` is a nested
  [call](../tools/README.md#calls-and-answers).
- A call's **receipt** is its id, its path `[set, name]` and how it ended
  (`Receipt`).
- A **cell** is one script of a **REPL**, whose later cells see what earlier
  ones declared.

## Worker Loader

`@yaks/code-mode/worker-loader` provides an evaluator for Cloudflare's Worker
Loader. The host supplies the Loader binding and the bridge exposed over RPC. It
can also supply scoped egress, browser access, billing, and REPL objects. The
evaluator retries an invocation only when the runtime says it did not start, and
disposes the RPC call when the caller aborts.

`@yaks/code-mode/script-worker` holds what that evaluator needs of the Workers
runtime: `lending`, the egress, tail and browser a script's Worker is lent over
the host's own entrypoints, and `bridging`, its way back to the caller's tools.

## On a computer

`@yaks/code-mode/deno` provides an evaluator that runs each script in a `deno`
child of its own, killed when the script answers or is withdrawn. Every
permission is denied by name, and memory is limited to `LIMITS.memoryMiB`, so a
runaway script ends alone. The child calls the host's tools through its pipes.
It gives a script `tools` and `results`, without `fs`, `browser` or a REPL.
`LOCAL_LIMITS` allows a script there 10 minutes and 256 tool calls.

## Run a script

`catalog(registry)` preserves each provider and tool name as an object path, and
`declarations()` generates TypeScript from the registry's input and output
schemas. `execute(script, registry, runner, call, evaluate, strip)` records each
nested call through the runner with the outer call's actor, instrument and
source. The evaluator here is a stand-in that calls the bridge itself instead of
running the script.

```ts
import { catalog, declarations, type Evaluate, execute } from '@yaks/code-mode'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { executionComputed, registry, runner, toolsDoc } from '@yaks/tools'
import { equal, ok } from '@yaks/testing'

let tools = registry([{
  name: 'samples',
  tools: [{
    name: 'sample_read',
    description: 'Read a sample',
    run: (call) => [{
      entity: { eid: '$sample' },
      content: { body: 'seven' },
      output: { source: call.entity.eid },
    }],
  }],
}])
ok(declarations(catalog(tools)).includes('"sample_read": (args:'))

let vocab = loadVocab([toolsDoc])
let g = graph({ vocab, storage: ram(vocab, { computed: executionComputed }) })
let evaluate: Evaluate = async (_modules, bridge) => {
  let got = await bridge.call('samples', 'sample_read', '{}')
  return JSON.stringify({ value: got.content[0].text })
}
// The call that asked for the script, which each nested call names as its source.
let asked = { entity: { eid: 'ask' }, call: { args: {} } }
await g.apply([asked])
let answer = await execute(
  'return (await tools.samples.sample_read({})).content[0].text',
  tools,
  runner(g, { tools }),
  asked,
  evaluate,
  (_path, source) => source,
)
equal(answer.error, undefined)
equal(answer.value, 'seven')
equal(answer.calls.map((c) => c.path), [['samples', 'sample_read']])
```

`execute()` answers `{value, calls, error?}`: `value` is what the script
returned, and `calls` the receipts.

The `refused` option hears what the bridge refuses before any runner does (a
tool outside the scope, a limit, a malformed argument or `results.read`, a call
after the execution ended) as a runner's `refused` hears its own, each with the
nested call it refused: the id a call keeps from the bridge to the runner, so a
host deduping by call hears each call once. When a tool or the `hears` option
marks a nested answer `heard`, both the nested call's receipt and the
execution's answer carry `heard`.

## Scripts

The host also supplies a `Strip`, which reads a script's TypeScript as
JavaScript: yaks.app strips through its compiler Worker, which carries sucrase
so the kernel need not. The yaks.app connector exposes `code_mode`; omit
`script` to read declarations, with `search`, `offset` and `limit` for
discovery. For example, this script publishes HTML in an app:

```ts ignore
await tools.yaks.app_new({ slug, title, access: 'public' })
await tools.yaks.app_files({
  app: slug,
  files: [{ path: 'index.html', content: html }],
})
return await tools.yaks.app_deploy({ app: slug })
```

Each function answers the MCP result: `content`, `structuredContent`, and
`isError` for a tool's refusal. Check `isError` before depending on a tool's
success. A failed call's receipt has `isError` and the first KiB of its words.
Inner results stay in the isolate: a script reads, filters and joins there, and
returns only what the model needs. `code_mode` itself is excluded from nested
discovery and execution.

## Kept results

The host supplies `Kept` so a script can read results the harness saved in the
caller's graph through `await results.read(id)`. Nested tool calls and script
return values remain complete for programs. The agent harness keeps oversized
answers and gives the model a summary after execution.

```ts ignore
let rows = await results.read('result-id')
return rows.filter((row) => row.status === 'open').map((row) => row.id)
```

`results.read` reads the saved value exactly, within the caller's scope. Its
capability is revoked when the execution ends. yaks.app's `result_query` tool
runs jq against the same snapshots. Ordinary graph answers have rows at
`.result`; custom tool answers keep data under `.structuredContent`, with
accompanying text in `.content`.

The host's side is `kept`, with `read` for a script and `keep` for the harness.
This stand-in evaluator reads through the bridge as `results.read` does:

```ts
import { type Evaluate, execute } from '@yaks/code-mode'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { registry, runner, toolsDoc } from '@yaks/tools'
import { equal } from '@yaks/testing'

let tools = registry([])
let vocab = loadVocab([toolsDoc])
let g = graph({ vocab, storage: ram(vocab) })
let saved = new Map<string, unknown>([['result-1', [{ status: 'open' }]]])
let evaluate: Evaluate = async (_modules, bridge) =>
  JSON.stringify({ value: await bridge.read('result-1') })

let answer = await execute(
  "return await results.read('result-1')",
  tools,
  runner(g, { tools }),
  { entity: { eid: 'ask' }, call: { args: {} } },
  evaluate,
  (_path, source) => source,
  {
    kept: {
      keep: async (value) => value,
      read: async (id) => saved.get(id),
    },
  },
)
equal(answer.value, [{ status: 'open' }])
```

## Scripts cut off by a restart

`@yaks/code-mode/script-runs` keeps `script_run{attempt, changed}` on the call
that asked for a script, in the graph the call is recorded in. `began` names the
first attempt, and `changing` marks it before the first thing it does that may
change state. After a restart, `again` answers a new attempt only where the last
one was the first and had no mark, so a script that had only read is run again
once. The old attempt, if it still runs somewhere, is refused at its next
`changing`. A call with no record is not run again.

The host decides what may change state. yaks.app's Operator counts every nested
call but a read, every `fetch` but a GET or HEAD, a browser once the script
launches it, and a REPL cell. Its Worker logs what marked a script (`marking`)
and why a cut-off one was not run again (`again`'s `declined`).

## Limits

`LIMITS` is the default: 30 seconds of elapsed time and 16 tool calls.
`HOSTED_LIMITS`, which yaks.app passes as `limits`, allows 30 seconds of CPU,
120 seconds of elapsed time, 128 MiB of memory and 64 tool calls; a fresh
dynamic Worker runs each script there. Its tool bridge is revoked when the
execution ends. A script and its ordinary tool arguments each have a 64 KiB
limit. A serialized result, kept result read or script answer has a 32 MiB
limit. A script's failure leaves started writes in flight. A receipt with
`pending: true` means the outcome is still unknown.

## Files, network and browser

The hosted adapter supplies `fs` with a request-local `/tmp` and `/apps/<app>`
for draft files. App file operations use the ordinary `app_files` tool with its
draft selection, permissions and receipts. App files whose `readFile` calls
start together, as in a `Promise.all`, are read by one `app_files` call for each
app, and by more where they pass the bytes one call answers. The host gives the
isolate an egress binding for HTTP requests. Pass `app` to use that app's
connection sentinels. Egress holds the credentials and sends them to
destinations the connection permits.

A host that passes `browser`, puppeteer's module, gives a script that names
`browser` a `browser.launch()`: puppeteer launches on the Worker's
`env.BROWSER`, which the host lends, and every browser the script launched is
closed when the run ends. A script that does not name it loads no puppeteer. A
run that ends on a browser command nobody answered says whether each page still
answers and which requests it had open. Cloudflare's ordinary browser has no
WebGL; `browser.launch({ lab: true })` opens its experimental one, which draws
WebGL on the CPU.

A host that passes `files` gives the script `fs`, and each `/apps/<app>`
operation becomes an `app_files` call in the `yaks` tool set, with the draft the
host named. A host that also passes `mount` says where a longer path leads, so
yaks.app takes `/apps/<space>/<app>` too. Here a stand-in `app_files` answers,
and the evaluator calls the bridge as `fs.readdir('/apps/recipes')` does:

```ts
import { type Evaluate, execute } from '@yaks/code-mode'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { executionComputed, registry, runner, toolsDoc } from '@yaks/tools'
import { equal } from '@yaks/testing'

let got: unknown
let tools = registry([{
  name: 'yaks',
  tools: [{
    name: 'app_files',
    description: 'Work with app files',
    outputSchema: { type: 'object' },
    run: (call) => {
      got = call.call?.args
      return [{
        entity: { eid: '$files' },
        output: {
          source: call.entity.eid,
          value: { files: [{ path: 'index.html' }] },
        },
      }]
    },
  }],
}])
let vocab = loadVocab([toolsDoc])
let g = graph({ vocab, storage: ram(vocab, { computed: executionComputed }) })
let asked = { entity: { eid: 'ask' }, call: { args: {} } }
await g.apply([asked])
let evaluate: Evaluate = async (_modules, bridge) => {
  let listed = await bridge.file!('recipes', JSON.stringify({ op: 'list' }))
  return JSON.stringify({ value: listed.structuredContent })
}

let answer = await execute(
  "return await fs.readdir('/apps/recipes')",
  tools,
  runner(g, { tools }),
  asked,
  evaluate,
  (_path, source) => source,
  { files: { app: 'recipes', draft: 'draft-1' } },
)
equal(got, { op: 'list', app: 'recipes', draft: 'draft-1' })
equal(answer.value, { files: [{ path: 'index.html' }] })
```

The script below needs Cloudflare's headless Chrome, so it does not run here:

```ts ignore
let opened = await browser.launch()
let page = await opened.newPage()
await page.goto('https://example.com')
return await page.title()
```

The host's side is one option: puppeteer's source, which the evaluator receives
as a module of the script that names `browser`.

```ts
import { type Evaluate, execute } from '@yaks/code-mode'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { registry, runner, toolsDoc } from '@yaks/tools'
import { equal } from '@yaks/testing'

let tools = registry([])
let vocab = loadVocab([toolsDoc])
let g = graph({ vocab, storage: ram(vocab) })
let puppeteer = 'export default { launch: async () => ({}) }'
let evaluate: Evaluate = async (modules) =>
  JSON.stringify({ value: modules['puppeteer.js'] ?? null })
let script = async (code: string) =>
  (await execute(
    code,
    tools,
    runner(g, { tools }),
    { entity: { eid: 'ask' }, call: { args: {} } },
    evaluate,
    (_path, source) => source,
    { browser: async () => puppeteer },
  )).value

equal(await script('await browser.launch()'), puppeteer)
equal(await script('return 1'), null)
```

## REPL cells

A host that passes `repl` runs the script as a cell of that REPL
(`@yaks/code-mode/repl`). The cell's Worker exports `Cell`, a Durable Object
class the host runs as one facet for every cell, so `storage.sql` and
`storage.kv` are one database across cells. When a cell ends, its top-level
values that structured clone can copy, and that fit together in the 2 MB a
Durable Object holds under one key, are kept there, and the host keeps their
names and each function and class declaration's source (`cells`), so the next
cell declares them again before its own code (`carry`). `declared` (./scan.ts)
reads what a cell declares from its tokens. A browser-capable host also lends
`browser` to a cell when a restored declaration names it. This is a fresh
binding for that cell, not a browser session kept from an earlier cell.

`@yaks/code-mode/repl-rows` keeps a REPL and its cells as rows (`opened`, `ran`)
in a graph the host names, held in the process (`storeIn`) or reached over a
wire. `@yaks/code-mode/repl-object` is the Durable Object class that runs the
cells on Cloudflare; its alarm, an hour after the last cell, drops what they
kept.

A Dynamic Worker computes on the thread of whatever loaded it, which stands
still meanwhile. A run passed `apart` is loaded by a new object of that class
instead (its `once`), so its caller keeps answering. Nothing of it is kept.
Aborting the run calls the object's `stop`, which ends the script there, and the
object has a later orphan cleanup if its caller is gone. The host sends the
execution deadline to the script over its bridge so the script can return its
report before the host disposes the call. A host with no REPL objects loads it
as any other script.

```ts
import { type Carried, cells, described } from '@yaks/code-mode/repl'
import { equal } from '@yaks/testing'

let carried: Carried | undefined
// A stand-in for the cell's Worker, which reports the names it kept.
let run = cells(
  { read: () => carried, write: (c) => carried = c },
  async () => JSON.stringify({ value: null, $kept: ['rows', 'twice'] }),
)
let answer = await run(described({
  'user.js': '/*carried*/\nlet rows = [1]\nfunction twice(n) { return n * 2 }',
}))
equal(answer, '{"value":null}')
equal(carried, {
  values: ['rows'],
  declarations: { twice: 'function twice(n) { return n * 2 }' },
})
```

## Runtime

The runtime contract follows Cloudflare's
[Worker Loader API](https://developers.cloudflare.com/dynamic-workers/api-reference/),
[egress control](https://developers.cloudflare.com/dynamic-workers/usage/egress-control/)
and
[custom resource limits](https://developers.cloudflare.com/dynamic-workers/usage/limits/).
