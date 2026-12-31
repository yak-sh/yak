# @yaks/claude

Claude Code print mode as a one-turn model: each request to it is answered by a
signed-in `claude -p`. It is not the outside-agent adapter in
[@yaks/spawn](../spawn/README.md): [@yaks/harness](../harness/README.md) owns
execution, permissions, machine routing, calls, results and the transcript.

## Terms

A **model**, a **provider**, a request and a reply are
[@yaks/model's](../model/README.md). The **CLI** is the `claude` executable. A
**step** is one request and the reply it gets, answered by one CLI process. A
**frame** is one line of the CLI's stream-json output, and a **turn** (`Turn`)
is what the frames of one step come to.

## Use

Compose `@yaks/claude` alongside `@yaks/harness` to declare its reply metadata,
then choose the provider and a Claude Code model alias or full name:

```sh
yak session new 'Read the task graph' --provider claude --model haiku
```

The harness host needs the `claude` executable and subscription sign-in. A
request that names an `account` (an `account{home}` directory) runs its CLI
signed in with that account (`CLAUDE_CONFIG_DIR`, none for `~/.claude`, and the
account's long-lived token where `account{token}` names one), and the plan
limits its reply carries are that account's; the harness names the one the spawn
picker gives the session (@yaks/session/accounts `accountUsing`), so native
sessions leave the account a person is talking on to them. A request that names
none, such as a trial's, signs in with the account the host lends
(`Lent.signIn`), which refuses where no offered account has room. Model and
provider selection remain graph rows (`@yaks/model`); `list()` advertises
`haiku`, `sonnet`, `opus`, resolved by the installed CLI. No default model,
release, context window or API price is invented here. A full model name can
also be requested and confirmed by the normal provider resolver.

`claude(options?)` is the model itself, for a host that asks it directly:

```ts ignore
// Needs the `claude` executable and a subscription sign-in.
import { claude } from '@yaks/claude'

await using model = claude()
let reply = await model({
  model: 'haiku',
  items: [{ kind: 'user', text: 'Say hi' }],
  tools: [],
})
```

`@yaks/claude/provider` is the facet a config names, and `listing()` the names
it advertises:

```ts
import { listing } from '@yaks/claude'
import { providers } from '@yaks/claude/provider'
import { claudeDoc } from '@yaks/claude/vocab'
import { equal } from '@yaks/testing'

equal(listing().map((m) => m.name), ['haiku', 'sonnet', 'opus'])
equal(Object.keys(providers({ env: () => undefined } as never)), ['claude'])
equal(Object.keys(claudeDoc.$defs!), ['claude'])
```

## One step, one owner of tools

Each step is answered by its own CLI process in an empty temporary directory,
which reads stream-json input and writes stream-json output. The step's explicit
system prompt arrives in the process's `initialize` control request, and the
graph history as JSON transcript data in one user message. Settings sources,
hooks, slash commands, auto-memory and nonessential traffic are disabled. A
plugin that managed settings enable loads all the same, so each step's
environment holds `YAK_MODEL_STEP` (`STEP_ENV`), which tells such a plugin that
the harness keeps this conversation. `--tools` enables ToolSearch and, when
allowed, the web tools. The harness is an SDK-hosted MCP server
(`sdkMcpServers`): the CLI asks it for its tools over the same stdin and stdout,
and it advertises exactly the request's tool definitions. Claude Code loads
deferred MCP tools with ToolSearch, so discovering one does not change the tool
catalog in the cached prefix. What a search loads is gone with the step's
process, and one written after a harness call never runs. The reply lists each
search among its reads (`Reply.web`, marked `own`) with which of those happened,
so later steps read it beside the words that announced it. The MCP server
**never executes a tool**: a `tools/call` is never answered. On the completed
assistant tool-use frame the adapter kills the child, returning neutral calls to
the harness, whose ordinary loop persists and executes them. A call names its
tool bare (`graph_query`) or as the CLI lists it (`mcp__harness__graph_query`);
a call to a tool the step did not offer reaches the harness as asked, and the
harness answers it with a refusal the model can read and recover from.
`--max-turns` also bounds the CLI's loop. Text-only completion must end in a
successful result. `--include-partial-messages` makes the CLI send text as it is
written, and each piece reaches the request's `onText` as it arrives; the
completed frame tells only what no piece carried. There are no retries within
this adapter; durable submission/acknowledgement uses the same model callbacks
as the HTTP providers.

`input(request)` is the user message a step sends, `argv(model, effort?, web?)`
the CLI's arguments, `opening(request, web?)` the control request that carries
the system prompt, `items(message)` what one assistant frame says, and
`read(request, frames)` the turn the frames come to:

```ts
import { argv, input, items, opening, read } from '@yaks/claude'
import { equal } from '@yaks/testing'

let request = {
  model: 'haiku',
  instructions: 'Answer briefly.',
  items: [{ kind: 'user' as const, text: 'hello' }],
  tools: [],
}
equal(argv('haiku').slice(0, 3), ['-p', '--model', 'haiku'])
equal(JSON.parse(input(request)).type, 'user')
equal(JSON.parse(opening(request)).request.subtype, 'initialize')

let call = {
  type: 'tool_use',
  id: 'c1',
  name: 'mcp__harness__graph_query',
  input: { q: '.task' },
}
equal(items({ id: 'm0', content: [call] }), [
  { kind: 'call', id: 'c1', name: 'graph_query', args: '{"q":".task"}' },
])

let said = { id: 'm1', content: [{ type: 'text', text: 'Hi' }] }
let turn = await read(request, [
  { type: 'system', subtype: 'init', session_id: 's-1' },
  { type: 'stream_event', event: { type: 'message_start', message: said } },
  { type: 'assistant', message: said },
  {
    type: 'stream_event',
    event: { type: 'message_delta', usage: { output_tokens: 2 } },
  },
  { type: 'result', subtype: 'success' },
])
equal([turn.session, turn.terminal], ['s-1', true])
equal(turn.reply?.items, [{ kind: 'assistant', text: 'Hi', id: 'm1' }])
equal(turn.reply?.usage?.output_tokens, 2)
```

A message the CLI ends with `error: "rate_limit"` or `"server_error"` (a 429 or
a 5xx) is `busy` and passes, as an API's is: the session asks again after a
backoff, and where the stream said a plan window is spent, defers until it
resets, an hour at most. A login the CLI no longer holds
(`"authentication_failed"`) is `no_credential`. Any other error is the CLI's no
(`claude`).

## Plan limits

`metered(info)`, from `@yaks/claude/limits`, is the readings in a
`rate_limit_event`: each plan window's percentage used and when it resets.

```ts
import { metered } from '@yaks/claude/limits'
import { equal } from '@yaks/testing'

let week = { utilization: 0.25, resetsAt: 1794913200 }
equal(metered({ unifiedWindows: { seven_day: week } }), [{
  provider: 'claude',
  window: 10080,
  used: 25,
  resets: '2026-11-17T11:00:00.000Z',
}])
```

## The web

A step reads the web with the CLI's own `WebSearch` and `WebFetch`, as a step on
an API reads it with the API's hosted search and fetch (@yaks/anthropic,
@yaks/openai): on by default, off with the provider's `web: false` option or
`HARNESS_WEB=0`. Isolated sessions cannot browse. The tools are also off for a
request held to `sites`, which the CLI cannot enforce. The CLI runs them itself
within the step, up to eight uses, and the model goes on with what they read in
a message of its own; the reply holds the text of every message, its usage their
sum, and ends at a harness call or the turn's result as any step does. The reply
lists each use and what it answered (`Reply.web`), which the runner keeps in the
transcript so later steps read it, as it does for an API's (@yaks/session, "The
transcript").

The graph records each ask, assistant text, requested call, harness result, CLI
session/message ids and reported token usage: input, output, what was read from
the prompt cache and what was written to it, a write kept an hour counted apart
since it lists at more. The reply names the release its alias resolved to, and
the request is weighed at that release's price (@yaks/session `ask.served`).
Claude's displayed dollar estimate is not a subscription charge and is not
recorded as a paid API bill. Cancellation kills the child and trashes its
directory.

## A process started before its step

The CLI takes 0.3–0.6 s to start, before it reads its input. Nothing of a step
is in its arguments except the model and effort, so each step takes a process
already started for them and, once its own input is sent, starts the one the
next step takes. A process answers one step and is then killed: one step's input
never reaches another's reply. A waiting process doesn't hold its host open
(`unref`); it reads end-of-file and exits when the host does. Each holds about
190 MB while it waits, one for each model and effort asked for. The model is
`AsyncDisposable`, which ends the waiting ones.

A systemd worker configured with `YAK_CLAUDE_SCOPE_OWNER` starts each CLI in a
capped `app.slice` scope, not the worker’s service cgroup.

Each process leads its own process group, so a signal to the host's group (a
stopped command that started the host) doesn't end a step the host is draining.
One that ends without completing its turn, killed or crashed, is a retryable
`claude_exit` naming the signal or exit code. A step that had already shown text
is asked again too, going on from that text (`retry.continues`).

The CLI pipes use the same idle watchdog as HTTP model streams. A gap in
progress ends the child process and reports a retryable `stalled` model error.
The default is five minutes, and `provider{stall_timeout}` sets the provider's
own limit in seconds.

## What the cache can find again

A step's message begins with the last step's blocks, so the cache finds them
from the mark that step left. It looks back 20 blocks from a mark, and the CLI
sends all four marks a request may hold. A reply's calls therefore share one
block, a JSON line each, and so do their results, followed by the pictures among
them: a step of many parallel calls stays within reach. The transcript's mark is
on its last text block, since the CLI removes a mark set on a picture. A change
to an earlier block, or 20 or more new ones, sends the whole transcript again at
the write price.

## When the cache goes cold

The CLI chooses how long the prompt cache keeps a prefix, and a reply names no
expiry. `mark(reply, cache)` writes
`claude{response_id, session_id, cache_expires_at}`: the expiry is the request's
start plus the lifetime its provider row records, `provider{cache_retention}` in
seconds ([@yaks/model](../model/README.md), "Cached-prefix expiry"). Where the
row records none the expiry is null, which every reader takes as cold. A host
reads `mark` from the provider:

```ts
import { providers } from '@yaks/claude/provider'
import { equal } from '@yaks/testing'

let { claude } = providers({ env: () => undefined } as never)
let reply = { id: 'm1', model: 'haiku', items: [], claudeSession: 's-1' }
let requestedAt = Date.parse('2026-01-01T10:00:00Z')
equal(claude.mark?.(reply, { requestedAt, retention: 3600 }), {
  claude: {
    response_id: 'm1',
    session_id: 's-1',
    cache_expires_at: '2026-01-01T11:00:00.000Z',
  },
})
```

Claude Code 2.1.322 signed in to a subscription keeps a prefix for an hour, on
`fable` and `haiku`: a prefix sent again within 55 minutes is read from the
cache, and after 65 it is written again. A `claude` provider row for such a
sign-in records `cache_retention: 3600`.

## What is not graph-native

`claude` owns subscription authentication, transport/init diagnostics, internal
prompt additions, thinking and token/cache accounting. Its private state cannot
be exported into the neutral `Model` interface. We retain reported token usage,
not hidden thinking or CLI diagnostic traffic. The CLI is a host integration,
not a session machine; it has no task checkout and its built-ins cannot work on
one. Like other process integrations this is not an OS security sandbox.

We deliberately do **not** use `--resume`. A resumed CLI conversation would own
context, compaction, instructions and tool results outside the graph. Instead,
the graph history is replayed as data on every ask (not native Anthropic
assistant/tool-result wire blocks), for a single source of truth. Each item is
its own text block of the one user message, so the next ask's message begins
with this one's and the prompt cache holds all but the items since. Sent as one
string, the whole transcript missed the cache on every ask: a second ask on a
27K-token transcript wrote 27,741 tokens to the cache, and as blocks it writes
614 and reads 34,857. `--no-session-persistence` prevents saved CLI conversation
threads. CLI aliases may change with Claude Code. `--bare` cannot be used for
this subscription-backed path: its help explicitly disables OAuth. Images, typed
questions and model-native inputs fail explicitly before spending.

A `native` marker on harness transcripts distinguishes them from managed outside
sessions. A native session asking the `claude` provider is answered on the
Claude subscription; the spawn adapter remains for an outside Claude Code agent,
its built-in tools and saved threads, run only when a spawn names it
(`claude-code`).

Tested against Claude Code 2.1.322. Tests hand `read` the CLI's frames in
process, never a paid Claude invocation. A live probe should use `--model haiku`
and stay short.
