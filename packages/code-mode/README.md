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
draft selection, permissions and receipts. The host gives the isolate an egress
binding for HTTP requests. Pass `app` to use that app's connection sentinels.
Egress holds the credentials and sends them to destinations the connection
permits.

A host that passes `browser`, puppeteer's module, gives a script that names
`browser` a `browser.launch()`: puppeteer launches on the Worker's
`env.BROWSER`, which the host lends, and every browser the script launched is
closed when the run ends. A script that does not name it loads no puppeteer.

## REPL cells

A host that passes `repl` runs the script as a cell of that REPL
(`@yaks/code-mode/repl`). The cell's Worker exports `Cell`, a Durable Object
class the host runs as one facet for every cell, so `storage.sql` and
`storage.kv` are one database across cells. When a cell ends, its top-level
values that structured clone can copy are kept there, and the host keeps their
names and each function and class declaration's source (`cells`), so the next
cell declares them again before its own code (`carry`). `declared` (./scan.ts)
reads what a cell declares from its tokens.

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
