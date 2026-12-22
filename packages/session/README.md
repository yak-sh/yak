# @yaks/session

`@yaks/session` stores conversations as graph transcripts, derives their status,
manages claims, and runs model and tool turns. It does not start an
operating-system process.

<a id="install"></a>

```sh
deno add jsr:@yaks/session
# or: npx jsr add @yaks/session
```

## Prompt-cache observations

`yak session cache` reads request usage without keeping a second rollup. It
reports token-weighted cached share and separate groups for session, provider,
model and path. `--requests` adds each observation's id, time, counts and share.

```sh
yak session cache --until 2026-10-01T20:10:00Z
yak session cache --from 2026-10-01T20:10:00Z
yak session cache --from 2026-10-01T20:10:00Z \
  --until 2026-10-02T00:00:00Z --session S-123 --requests
```

Dates are ISO instants with a timezone, selected by request `created.at`. `from`
is inclusive and `until` exclusive: the two sides of the 20:10 UTC cut never
overlap. Without bounds, all observations are read. Undated observations appear
only in an unbounded report.

`cached_share` is `reported_cached_tokens / reported_input_tokens`, summed over
requests reporting both counts, not an average of request percentages. It is
null when that input denominator is zero. `input_tokens` and `cached_tokens` sum
all reported counts; the paired `reported_*` totals explain the share.
`unknown_cache_input_tokens`, `unknown_input_requests` and
`unknown_cache_requests` expose missing coverage; `zero_cache_requests` counts
explicitly reported zeros. Requests not yet reporting usage remain unknown.
Imported CLI entries can carry `ask{to, through}` too; `session{transcript}` on
their session still identifies them as imported. Imported entries can be
cumulative turn totals rather than individual requests. They are excluded from
`total` and the session, provider and model groups, so these never mix
cumulative imports with per-request usage. `imported_observations` counts the
excluded entries; `groups.path.imported` keeps their totals separately, and
`--requests` retains the individual observations. An endpoint that omits cached
usage (or reports null) is unknown, not a cache miss; it does not enter the
share denominator.

Paths come from existing provenance: a session without `session{source}` is
`native`; `session.source` → `call{source}` → `build{}` is `builder`; a source
call whose registered `tool{name}` or `call{name}` is `session_compact` is
`compaction`; another source is `other`. Usage-only entries are `imported`.
Provider and model names are resolved from their rows; missing identity is
`unknown`, not guessed from output text.

`cacheOf(rows, metadata, options)` is the pure reducer.
`cacheRead(graph,
options)` accepts only `read` and `get`, so an app-store
consumer can use the same report without a box-specific adapter. Both are
exported by `@yaks/session`; there is no second consumer needing aggregation in
`@yaks/model` yet.

## The meter line

Each model turn carries one line beside the transcript, in the request's
`turnContext`, so the cached conversation never changes for it:

```text
Meter: the last request held 41,203 of a 200,000-token context window (21%); the oldest lines are summarized past 100,000 tokens; this session has spent $0.42.
```

The context is the input the provider counted for the newest request since the
last checkpoint, the window is the model's (`windowOf`), the summary point is
present where a summarizer is set, and the spend sums the session's `cost` rows.
Where the account the step runs on is over its weekly pace (`Deps.account`'s
`over`), the line says so and asks the model to finish the work in hand rather
than widen it:

```text
Meter: …; this session runs on .claude-teams-bob, 3.2 points over its weekly pace, so finish the work in hand rather than widen it.
```

`meterLine(figures, more)` words it; a host words it its own way through
`Deps.meter`, as the Operator gives spend as a share of its space's budget. A
host's words are the whole meter: the rates and spawn tree below, which are in
dollars, are not added to them. The model reads it to choose for itself to fork,
script, drop or summarize before a summary must.

The meter also shows the selected model's API rates and output limit, the latest
recorded request cost, and the session's path and spend in the spawn tree. Child
spend follows `spawned{parent}` and excludes copied or inherited history. The
weekly account meter reports observed plan usage against pace. Tree points are
estimates only where a model has a calibration; API-equivalent cost is not
converted to plan points. The meter states the budget goal: get more done per
token and keep background usage near zero.

The session page shows the latest stored `turn_meter{text, grade}`. A
model-issued delegation call names the ask that carried its snapshot in
`call{source}`. To review choices by tier, query for example
`.call.name=spawn,fork,session_spawn .call.source.turn_meter.grade=small`. This
includes calls that failed or were declined, not just children that started.

## Storage model

<a id="the-transcript"></a>

A session entity has a `session` component. Each transcript entry is a separate
entity with `entry{session, seq}`. A **bundle** is one entity's components as a
JSON object. The components beside `entry` determine its type:

| Components                            | Meaning                                    |
| ------------------------------------- | ------------------------------------------ |
| `content{body}` without `output`      | input from a person or system              |
| `ask{to, served, through}`            | a request to a model, and what answered it |
| `content{body}` with `output{source}` | model output                               |
| `call{to, name, id, args, source}`    | a tool call requested by a model           |
| `result{call}` with `content`         | a tool result                              |
| `heard` beside a result or report     | what it brought, a stranger wrote          |
| `using{provider, model, effort, …}`   | model selection on an input or ask         |
| `usage` and `cost` beside an ask      | what the request used and cost             |
| `questions{asked}`                    | typed questions for the next ask           |
| `answer{question, …}` with `output`   | a model's answer to one question           |
| `stop`                                | no further transcript work                 |
| `refusal{code}`                       | an expected failure                        |
| `exception`                           | an unexpected failure                      |

`entry.seq` is assigned transactionally when omitted. `appendEntry()` is the
usual way to append text.

```ts
import { graph } from '@yaks/graph'
import { modelDoc } from '@yaks/model'
import { ram } from '@yaks/ram'
import { appendEntry, sessionDoc, sessions } from '@yaks/session'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([sessionDoc, toolsDoc, modelDoc])
let g = graph({ storage: ram(vocab), vocab, plugins: [sessions()] })
await g.apply([{ entity: { eid: 'session' }, session: {} }])

await appendEntry(g, 'session', 'Please review this change')
await appendEntry(g, 'session', 'Build completed', {
  eid: 'notice:build-123',
  notice: true,
})
```

**Sending** is what goes to a model:
`sending{input, instructions, window, tools}`. It is selected independently of
`using{provider, model, effort}` on an input and recorded on each ask.
`sending.input` carries explicit model-native fields, such as lyrics or
duration, validated by the provider.

`sending.tools` names the tools a turn is offered: exactly those, found among
the runner's own and then among the ones it runs only for a turn that names them
(`Deps.named`, `offered()`); without it a turn gets the runner's own. Where no
input selected any, a host may name them for each ask (`Deps.resolveTools`: the
tools the transcript's persona contains), read when the instructions are and
recorded on the ask.

A tool marked `deferred` is offered without its schema: `tool_load` lists each
one by name and title, and the deferred tools a `tool_load` call names, or a
call to one, are sent from then on (./deferred.ts). A turn sends the deferred
tools the newest ask sent (its `sending.offer`) and those the entries since
load, so a turn anchored past the load, or windowed or summarized past it, still
sends them: the tools lead a provider's cached prefix, and a set that dropped
one would change all of it. A runner holding many tools sends the few most turns
use, and the rest cost a line each. A deferred tool runs whenever it is called;
only what is sent changes.

`sending.instructions` are the system instructions a turn is asked with (an ask
keeps its predecessor's while the prefix that one cached is unexpired,
`cachedInstructions`), and `sending.window` bounds what it sends: the newest
that many lines, reaching back to the input that began the turn they cut into,
so a long transcript costs a turn no more than a short one. A line is what a
model is sent (an input, a reply, a call, a result); the asks and errors kept
beside them are not lines, and neither are the typed questions other turns asked
or their answers. Without an explicit window, a long native transcript is
summarized into a checkpoint once the next request would pass its limit: what
its model's context window holds beside the model's longest reply (its row's
`model.output`) and a margin of 4,096 tokens (`fits`), or `compact_at` on the
model's row, else on its provider's, else 500,000 tokens (`COMPACT_AT`), where
that is lower, since a request past it costs more than a summary saves. So a
250k model compacts near 250k and a 1M model at 500k. A runner may name a share
of the window instead (`Deps.compactAt`). The window is `model.context` on the
model's row, else `provider.context` on its provider's, else 128,000 tokens
(./compact.ts). What it weighs is what the model holds: the provider's count of
the newest request since the checkpoint, which includes any history an anchor
kept there, plus the lines since. The summary replaces all but the newest 10
lines (`KEEP`), counted among what is left after the drop below, so the most
immediate context is never summarized; a result kept stays with its call. Those
lines weigh at most a tenth (`KEEP_SHARE`) of the room under the limit that the
request's fixed part (instructions, tools, turn context, measured from the
request itself) leaves, so most of that room is free for new turns whatever the
window; past it fewer are kept. More are kept only where the summarizer's own
window could not read the rest. No checkpoint follows another within `GAP` asks,
so a window set too small summarizes every few steps, never every step. The next
turn reads that summary and the entries after its boundary. A provider anchor
before the checkpoint is not reused. A provider that no longer holds the reply
an anchor names (it expired) refuses with `UNANCHORED` (@yaks/model): the ask
ends interrupted with that code, and the next turn sends the whole conversation
once, so the ask answering it anchors the turns after. Every request names its
session as `Request.conversation`, so between checkpoints a provider that keys
its prompt cache by conversation reads the unchanged prefix from it.

The yaks.app Operator and the local native harness load the `contextManagement`
runner plugin. After the provider's recorded cache expiry, a request omits old
turn notes, answered calls and their results, and answered worker reports. User
messages, assistant replies, and calls still in progress stay in the request.
The omitted lines remain in the graph. When a settled reply used more than
28,000 input tokens, the plugin can use the runner's summarizer to prepare a
checkpoint for the next request. This is a separate model call with its own
recorded usage. Hosts supply its lifetime and may narrow which conversations it
prepares.

A session that wears `drops{}`, or whose persona does, shrinks without a
summary. A host whose personas wear bases kept in another graph says whether a
session drops through `Deps.drops`; @yaks/harness reads the persona and each
base under it, so the yaks.app Operator drops because its base persona says so.
It leaves out what it has replied past: each of its own calls with its result,
and each worker's report, that came before the request its newest reply
answered. That reply is what keeps what the session took from them. A worker's
report is the end of a child as its parent was told it (`delivery`), or what a
session it started wrote to it through the bus (`attention{worker}`). A person's
words and the session's own replies are never left out, a call still running
stays with every answer to it, and a fork leaves its parent's lines to its
parent. Leaving out is the `archived{}` mark, so no model is asked, the row
stays, and its result is still read by id (`result_query`). It happens at two
moments:

1. A request starts after the provider's cache of the one before has expired
   (`cold`, from the ask's recorded `cache_expires_at`). The request pays for
   its whole context either way, so the drop costs nothing. An ask whose
   provider recorded no expiry is not cold.
2. The next request would pass the limit while the cache is warm. The drop is
   done first and costs one cache write; where a summarizer is set, the summary
   follows only if what is left still passes the limit. A session with no
   summarizer (@yaks/harness `compact: false`) is never summarized, but its
   marks still leave here.

Any session also says for itself what it no longer needs, with the `drop` tool
(`sessionTools()`, ./drop.ts): a finished call, named by the id it carries, with
every answer to it (an old screenshot, a long listing it has read), or a
worker's report by its line id. The tool marks those lines `droppable{}` and
answers the line each dropped result is read again by; the same two moments
archive them, whether or not the session wears `drops{}`. The model states the
intent and the runner picks the moment: a marked line is still sent until then.
A person's words, the session's own replies, a call still running, a line of
another session and a line already behind a summary are refused, each with its
reason.

A session can also put its own summary in place of a stretch of its context,
with the `summarize` tool (./summarize.ts): every line it reads from `from`
through `through` (a call's id or a line's id at each end; without `from`, from
the oldest line after the summary in force, and without `through`, through the
newest), a person's words and its own replies included, and a call with every
answer to it. Each is marked `droppable{}` and `summarized{call}`, and the same
two moments archive them. The summary is the call's own `summary` argument, so
it stays in the transcript where the model wrote it and needs no line of its
own. `expand` with that call's id answers with the lines as they were said, and
leaves the cached prefix as it is. A call still running stays, and is named in
the answer. Each result a model reads names its call's id
(`From the read tool (call c1):`, ./project.ts), so the model has an id to name.
A session that summarizes as it goes keeps itself under the limit: the drop
before a checkpoint takes those lines first, and the checkpoint follows only if
what is left still passes it.

A drop changes the archive marks, so the next request replays the conversation
with no provider anchor. A checkpoint stands while the lines it read keep their
marks: what it summarized, and the summaries before it. A drop after the
checkpoint leaves it standing; one before it means the words and replies it
summarized are sent again.

A fork has `fork{from}` on its session entity. Its logical transcript contains
the parent transcript through the referenced entry, followed by its own entries.
Provider continuation data is stored as a provider-specific component on an ask
entry; for example, `@yaks/openai` stores `openai{response_id}`.

A model that takes over a conversation another harness ran (its newest model
selection or request was imported, `lines{file, start}`) is told so first:
`handoffOf(g, session)` is the note (`handoff`) saying what it ran on, that its
tool calls were that harness's own, and the files its calls named (`touched`). A
model whose window cannot hold the conversation reads it summarized, as any long
transcript is.

A fork reads its parent's lines where they are, so both live in one store. To
begin a session in another store with a transcript's lines,
`grafted(lines,
session)` gives the rows that write them as that session's first
entries: what was said, asked and answered, each reference between them naming
the copy, and nothing the provider or the original session kept for itself
(provider data, costs, prompts, archive marks). yaks.app begins a visitor's
conversation with a home-page demo's this way.

`spawned{parent, notice, quiet}` selects passive completion delivery. With
`notice: true`, `deliverChild(g, child, now)` writes one `notice{child}` entry
in the parent instead of waking it. A settled chat waits `quiet` milliseconds
after its latest input and for its helpers to finish; failure and stop close it
immediately. The return value is the quiet deadline the host should wake at, or
`undefined`. The receipt's `delivery{child, outcome, through}` records its last
covered entry. Delivery marks the child `completed{}`; a host clears that mark
when accepting another input and schedules only children without it. Continuing
the child refreshes that same notice after it closes again. A child that heard a
stranger (an entry of its own carries `heard`) reports `heard`, by receipt,
notice or `wait`, so its parent's host narrows the turn that reads it as it
would its own.

Helpers spawned by a passive child inherit `spawned.notice`, report to their
immediate parent, and their reports are included in that parent's closing
notice. Failures also send one passive notice to the main thread above that
chain. `noticeParent(g, child)` finds that thread;
`raiseNotice(g, child, body,
eid)` builds a passive notice bundle for
exceptional work needing it. `spawnChild(g, parent, {prompt, model?})` submits
helper work through the same admission path as the model's spawn tool, without
inventing a model call in the parent's transcript.

Session status is derived from entries rather than stored. `statusOf()` returns
`empty`, `pending`, `running`, `settled`, `stopped`, or `failed`.
`sessionDerived` exposes the corresponding `session.status` SQL-derived
property, and `statusComputed` the same rule for @yaks/ram's `computed`, so
`.session.status=running` answers alike in memory. A stop remains effective
until new input resumes the transcript; late model replies and tool results can
be recorded without admitting more work. An unanswered call from the newest
model request keeps a transcript `running` regardless of later entries. In a
transcript with no request, as one only a harness recorded, the calls that count
are those made since the newest input. Otherwise, input/result means `pending`,
ask/call means `running`, output means `settled`, stop means `stopped`, a
provider's error beside an interrupted ask means `pending` (the pool asks
again), and exception, an error beside a completed ask, three consecutive
errors, or one error coded `limit` (`LIMIT`, a request refused at a ceiling,
which asking again would meet too) means `failed`. No entries means `empty`.
There is no separate `input` component.

Besides `session.ended`, one mark on the session's row bears on it: a session a
process of its own runs (@yaks/process `process` with no `exit` yet, as a
spawned CLI run wears) reads `running` where its entries say `pending`, since
that process owes the answer, not the runner. `marksOf(row)` reads both for
`statusOf(entries, marks)`.

A request's `cost{dollars, reported}` (@yaks/model) is written beside its
`usage`: the provider's own dollars where it reports them, and otherwise, in the
same transaction, the usage weighed at the `price` on the row of the model that
answered it (`weighing`, a precondition of `sessions()`). `session.cost` is
computed, never stored: the sum of its entries' `cost`, absent where none
records any. Whole session reads omit this transcript-wide sum; name
`session.cost` in a filter or `.fields=session.cost` to compute it.
`sessionCost` is its SQL, registered in `sessionDerived`.

Applications that run a session add components from other packages:
`process{pid, command, cwd}` and `exit{code}` describe its program;
`worktree{repository, path}` describes its checkout; `spawned{parent, call}`
describes delegation; and @yaks/file's `lines{file, start}` records the line of
the file an imported entry was read from. Start, latest-input, and finish times
are entry `created.at` values. The last `content` and `usage` record what the
run produced. Persona and role remain referenced entities.

`archived{at}` is the general `@yaks/kernel` visibility marker. Archiving a
session does not stop its runner, release claims, remove entries, or change
transcript status.

## What a session is called

`sessionName` names a session by the task it holds or worked, else its
`doc.title`, else its opening words. `titling(graph, runner)` handles
`session_title`: at a session's first reply or tool call, a small model writes a
few words from that exchange, kept as the session's `doc.title`, unless a task
or a title names it already. Only a host that registers the handler asks, as the
harness does, at one small request a session.

## Claims

<a id="a-lock-is-a-lease-not-a-patch"></a>

`claim{session}` is stored on the entity a session claims. A **batch** is a list
of bundles applied in one transaction. If a batch attempts to replace another
session's claim, the whole transaction fails with `Bounced`; the collision is
then recorded as `conflict{target, loser, holder, at}`: with `page` claimed by
`ada`, a batch holding `{ entity: { eid: page }, claim: { session: bo } }` fails
with `Bounced: <page> is already claimed by <ada>`.

Reclaiming with the same session is harmless. Set `claim: null` to release a
claim; release is unguarded so a caller can hand a claim over. The collision
check runs in the transaction's `precondition` phase, before cascades change
rows. After rollback, the `audit` phase records the conflict in a separate
transaction. Claims do not expire. Deleting a session releases its claims
through the graph cascade. `reapLeases(storage)` releases claims whose holder is
no longer a session; the `/service` duty runs it when it starts.
`endGone(graph, options)` (`@yaks/session/ended`), run hourly by the same duty,
writes `session.ended` on a session that is over, which is what makes a page of
live sessions a presence test (`.session !session.ended`). An outside harness's
session is over when its process is gone: Claude's by its running-process files,
where a subagent runs in its root session's process and also ends once its log
has been quiet for two hours, and Codex's by a fully imported log quiet for two
hours. A session with no transcript file is over once it has been quiet for two
hours, a day if its turn is unfinished; a claim keeps it while its turn is
unfinished or it is parked there (see below), and so does a wake still to fire
that reaches it (`awaited`, [Standing duties](#standing-duties)). The mark
leaves `updated` as it was.

A native session spawned on a task retains the assignment in `session.task`
after its claim is released. Requests include the task's terminal status when it
is done or cancelled. Once the transcript has settled and its children have
reported, the runner marks it `session.ended`. An explicit input can reopen it;
later child receipts are passive, and knocks and mention notices go to the
project instead of reopening the task session. A knock with no project waits for
explicit input. Other sessions still reopen on an addressed knock or letter.

What its entries leave unfinished then reads `stopped`; settled, failed and
empty keep reading that way. `session_release` frees what a marked session held.
`session_release` records work when a transcript ends or receives a claim after
ending, so a later worker releases those claims through the ordinary queue. A
managed run that ended cleanly keeps the claims it is parked on (see below), and
lets each go once its task finishes or nothing is left to wait for.

## Parking on a task

A transcript is **parked** on a task when its run is over (a native transcript
has settled; a managed run's process exited 0 and nobody stopped it) while the
task it holds still waits on a dependency: a `requires` or `contains` edge to a
task that has not finished (`@yaks/task` `dependencies`). When a dependency
finishes, `session_wake` wakes every transcript parked on a task that waits on
it, the same way for both kinds: it appends an input carrying the `using` in
force, naming what finished. `session_run` answers that input for a provider a
host lent a model for, and `@yaks/spawn` answers it by running the command line
again on the provider's own thread. Deleting the link to a dependency that has
not finished wakes the transcript parked on the task it led from the same way
(`unlinked(graph, task, dep)`), read from the edge as the commit found it
(`@yaks/effects` `Event.before`).

Before parking, the transcript follows its unfinished dependency chains. It
claims unattended runnable leaves and receives an instruction to work them on
its existing provider. A resting worker that already holds a leaf receives the
instruction instead; a failed or missing worker's claim goes through
`session_release` first. Changes to claims and dependency links reconcile the
waiting ancestors, so losing a worker after parking resumes the work too.
Decisions, explicit outside blockers and tasks assigned to a person remain
external waits. A cycle, missing task or missing provider is reported to the
spawning session through a knock as soon as it is found; repairable dependency
problems also give the waiting transcript a turn to fix them.

News is a dependency that finished after the claim was taken, by somebody other
than the holder, or the link to an unfinished one going away. Each wake is named
for the transcript, the task and what it tells of, so the same news is told
once. A native turn settling or a managed run ending calls
`rouse(graph, session)`, so a dependency that finished while it ran is told at
once. `waits(graph, session, task)` says whether a held task still waits on
something the holder is to be woken for, `unanswered(graph, session)` lists what
a transcript was told that its last turn or run was not given, and
`told(graph, session)` everything it was told, for a run that never began.
`parkedLine(graph, session)` says where a parked transcript stands, for a
person, and `parkedAsks(graph, session)` lists the tasks it is parked on that
wait on a person: their open dependencies assigned to one. A wake records the
task it woke its transcript for (`woken{task}`), so `carrying(graph, task)`
finds the transcript already on a task, its claim held or let go, and
`handing(graph, session, task, body)` gives it an instruction instead of a
second run starting (`@yaks/spawn`), on the provider, model and account its last
request named; a transcript never given one gets none. @yaks/heal hands a
session that is over the bug its work raised the same way.

When `x` finishes, a transcript parked on `y` which requires `x` receives that
news and a request for another turn, carrying its previous provider choice. The
complete executable scenario, including those exact assertions, is beside `wake`
in [`wake_test.ts`](./wake_test.ts).

```ts
import { wake } from '@yaks/session'

// await wake(graph, 'x') // what session_wake runs when x finishes
```

## Running a transcript

<a id="when-something-runs-the-session"></a>

`react()` performs one required step: request a model response, run the next
tool call, or retry an error. `settle()` runs a transcript until it has nothing
more to do, under a lease named for it, so two processes never run one
transcript at once.

With a durable pool, each `session_run` effect performs one leased step. Inputs,
completed requests, context checkpoints and final tool results owe subsequent
steps in the transaction that records them. A run owed while this process is
already stepping the transcript joins that step, and the step's run owes one
more afterwards, unless the step wrote every change that joined it and left no
turn owed: a step's own reply wakes its transcript, and the step that wrote it
has answered that wake already. A run a stopping worker cuts short owes one more
too while its transcript owes a turn, or has ended and its end is not yet told
(a child's parent, its dispatch). A host that answers the words a turn took (a
reply sent back by text or mail) is told each time a pass finds a transcript
ended (`Runner.ended`), whether its step ended it or a stop was written while it
rested, and reads what to send with `answerOf(g, session)`: the reply in plain
words, a fault for its tracker where there was one, and the inputs the turn
answers, a helper's report standing for the words whose turn started it. A reply
said while newer words wait is told at once (`Runner.replied`), and read with
`answerOf(g, session, naming, true)`: the reply's own turn, the newer words
being the next one's, whether they were written before the reply or just after
it. `session_input` performs the same step for a new input that inherits
`using`, leaving an input that selects `using` to `session_run` so it owes only
one turn. Each `session_tool` effect claims and executes one call independently,
so several calls can run together. A background call (`tool_async`) is answered
by `PENDING` ("Pending; its result will follow. Do not wait on this call: wait
does not take its id."), which a request derives from the call. A model turn
starts while calls run only when there is something new to read: an input, a
result, or the Pending entry (`tool_progress`) a call is given when it outlasts
its patience (`PATIENCE`, 10 seconds; `Deps.patience`), since a call that has
run that long leaves other work worth doing. An input asks at once; a result or
a Pending waits until each call of its reply has answered or outlasted its
patience, since the model asked for them together. A call that answers sooner
costs two entries, the call and its result, and no turn of its own. A tool that
`waits` (on a process, a child, a task) is never given one: the model chose to
wait. Older transcripts hold a `tool_progress` entry beside every background
call, which still answers it.

A request carries each call's answer right after the reply's last call, in the
order of the calls, since many models pair a result with its call by position
rather than by id: its Pending where an earlier request sent one, else its
final. A final whose Pending was sent stays where it landed and names its call
by tool, id and arguments ("The pending shell call c1 {…} finished:"), as a
second output for the call on OpenAI and as a user line on providers that take
one output per call.

Any process working the `@yaks/effects` pool takes an owed step.
`running(g, runner)` is the handler a host registers, lent the models, tools and
limits it has; a transcript asking for a provider the host was lent nothing for,
such as a command line `@yaks/spawn` launches, is left to whoever answers it.

This complete example runs in memory with a local model function:

```ts
import { graph } from '@yaks/graph'
import { type Model, modelDoc } from '@yaks/model'
import { ram } from '@yaks/ram'
import { sessionDoc, sessions, settle, transcript } from '@yaks/session'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

const vocab = loadVocab([sessionDoc, toolsDoc, modelDoc])
const g = graph({ storage: ram(vocab), vocab, plugins: [sessions()] })
const model: Model = async (request) => ({
  id: crypto.randomUUID(),
  model: request.model,
  items: [{ kind: 'assistant', text: 'pong' }],
})
await g.apply([
  { entity: { eid: 'here' }, content: {} },
  { entity: { eid: '$provider' }, provider: { name: 'local' } },
  { entity: { eid: '$model' }, model: { name: 'example' } },
  { entity: { eid: 'session' }, session: {} },
  {
    entity: { eid: 'input' },
    entry: { session: 'session' },
    content: { body: 'Reply with pong' },
    using: { provider: '$provider', model: '$model' },
  },
])
await settle(g, 'session', { holder: 'here', model, tools: [] })
console.log(await transcript(g, 'session'))
```

Replace the local function with `responses({ credential })` from `@yaks/openai`
to use that provider; also load its `openaiDoc` vocabulary.

A host can lend an [executor](../model/README.md) through `Deps.executor`, or
return one as `Served.executor` from `resolveModel` for a selected provider. The
runner commits the original ask before `Executor.submit(call, request)`;
`request.call` and `call` name that ask. The executor freezes the request,
records `inference{executor, request, receipt}` on the ask, and dispatches the
same instance idempotently. The runner releases its lease while the receipt is
pending.

Model metadata is optional preparation, not a prerequisite for an ask.
`providerResolver` lists a provider's catalog only for a pending (unconfirmed)
model. A confirmed model with no price does not trigger another full listing:
some providers never publish prices. A provider with `info(name)` can still
supply per-model metadata. The runner's resolver shares in-flight discovery
across concurrent sessions and caches successful results (including missing
metadata) for five minutes. After a transient discovery failure it continues the
ask and cools down for at least a minute, or the error's longer retry delay. A
host can supply a fifth `report(error)` argument to observe exhausted metadata
discovery failures; permanent provider refusals still propagate. Provider
implementations own HTTP retry/backoff before that fallback. Its sixth argument
is the clock (@yaks/fp `Clock`, the runtime's by default) the cache expires by.

`providerResolver` accepts an executor factory as its fourth argument, keyed by
the selected provider's name. It prepares the provider's metadata and modalities
before submission and confirms the model on receipt. An executor's `available()`
returning false leaves new asks on the inline provider. Its `name` records
durable admission on the ask; older inline asks remain interrupted when a host
enables it.

On a later run, `Executor.resume(call)` reads the frozen request's outcome:
`undefined` leaves the ask pending, a reply completes the same ask, and a
terminal `ModelError` records its failure. A transport or receipt-read failure
is thrown for the effects pool to retry. Restart does not buy another response.
An ask committed before its request was frozen is dispatched under its original
id and transcript boundary. Changing `inference.receipt` owes `session_run` a
run; a receipt arriving while a lease is held is checked again when that lease
is released.

This example lends an executor through a provider selection. Its in-memory
methods illustrate the interface; a host supplies durable request storage,
idempotent submission, and receipt delivery behind them.

```ts
import { type Executor, type Model } from '@yaks/model'
import { type Served } from '@yaks/session'
import { equal } from '@yaks/testing'

let model: Model = async (request) => ({
  id: 'reply',
  model: request.model,
  items: [],
})
let submitted: string[] = []
let executor: Executor = {
  submit: async (call, request) => {
    equal(request.call, call)
    submitted.push(call)
  },
  resume: async () => undefined,
}
let served: Served = { name: 'example', model, executor }
await served.executor!.submit('ask-1', {
  call: 'ask-1',
  model: served.name,
  items: [],
  tools: [],
})
equal(submitted, ['ask-1'])
equal(await served.executor!.resume('ask-1'), undefined)
```

The hosted ask records its exact offered tool names in `sending.tools`, deferred
ones included. Returned tool calls keep those tools' stable graph identities,
and execution uses the source ask's offer even when a later input selects
different tools.

A host that doesn't stream writes `submitted{at}` on each ask it sends itself,
before the paid request. An ask a restart cut off with no saved result ends
`interrupted{code: restart}` and `failed{reason}`, and that mark says whether it
had been sent. A streaming host continues the turn from its transcript instead.

A provider refusal is recorded as `refusal{code}` with its
`response{body, headers}` beside it. A retryable request wears
`interrupted{code}` and `provisional{note}` while the effects pool still owes
another try. The pool gives it eight tries with backoff, resetting the tries
when a reply makes progress. A request not retried wears `failed{reason}`; new
input permits recovery without replaying completed tool operations.

An entry wearing `questions{asked}` (typed questions in Jev's terms, by name;
@yaks/model `Questions`) asks them with the next turn: the runner sends them as
`Request.questions`, and writes each of the reply's answers as its own entry,
`answer{question, noul, choice, score, confidence, probabilities}` with
`output{source}` naming the ask and a line saying it (`plan: forge, 0.82`), so a
person reading the transcript sees what was decided and a query can match
`.answer.question=plan&.answer.choice=forge`. A retry after an error asks them
again; a later turn does not, and reads neither them nor their answers: they are
rows for whoever asked, so a wake asking every few minutes never crowds the
conversation out of a window.

A streamed request is withdrawn by an entry carrying `cancel{target}` that names
its in-flight attempt: the run holding the transcript aborts it and records the
turn as interrupted. Models receive the abort through `Request.signal`; custom
models must observe it. Independent tool processes are not stopped.

Spawned children share one bound, `maxChildren`: a child waits
`dispatch.state: queued` until fewer than that many are `active`, and a child
waiting on its own children gives up its place while it waits.

The `wait` tool, like every wait here (`changes` in `@yaks/session/wait`), reads
again only once the store's revision has moved, on a beat that starts at 25 ms
and doubles to a second: a short wait answers about as soon as what it waits on
finishes, and a long one costs at most a read a second. Each read takes a task's
status marks (`statusComps` in @yaks/task) or a child's place and transcript
status, never a whole row.

A worker that leaves releases a child or task wait, and the next one runs the
same call again. Its timeout counts from the call, so restarts don't extend it.
An answer marks `timedOut` each child or task that had not finished.

<a id="recorded-tool-execution"></a>

Tool execution vocabulary belongs to `@yaks/tools`. The session loop builds a
runner for each step, executes transcript calls serially, and writes returned
text as `content{body}` plus `output{source}` beside a `result` entry with its
`call` and `ms` fields. A precommit rule adds `entry.session` to results before
sequence allocation. The general tool-runner plugin is not registered because
its effect-phase execution would race the session loop. A refused call is one
entry, its result carrying `refusal{code}` (the runner's `onResult`), and the
model reads it as that call's result. A tool answering `{text, with}` rather
than a string puts the components `with` names on its result entry beside its
words, so a host reading entries finds them there (an image it shows the model
beside the result). An unknown tool is handled by a refusing tool, producing
such a result. A durable `execution.state=running` without a result is not
replayed. On restart, a tool may recover its outcome from durable state;
otherwise the runner records an interrupted result so the model can inspect the
state before taking another action. The session then continues.

## Reading transcripts

<a id="bounded-transcript-reads"></a>

`transcript()` loads the full fork-aware history. A status, a runner step and a
tool snapshot read less: `reach()` returns the newest entries down to the oldest
one their decisions look at (the latest ask and the line it was sent through,
the turns a retry counts, the last stop, the newest checkpoint and what follows
it, the lines of a finite `sending.window`) and the older entries those name. It
answers `statusOf`, `openCalls`, `usingBefore`, `sendingBefore` and a model
turn's context as `transcript()` would, so a step costs the same on a short
transcript and a long one. A step running one call (`{ call: true }`) reads what
its tool reads of the turn, the prompts and the `using` and `sending` in force,
and no window: the turn sent that, not the call. A model turn (`{ turn: true }`)
reads on to its window only where the transcript is pending: one running its
calls, settled, stopped or failed is sent nothing, and its turn reads what a
call's does. What it looks for beyond those newest entries (the open calls, the
newest `using`, `sending` and stop) a graph remembers, and the next reading asks
only the lines appended since and the ones it found. So it does the lines of a
window below the newest page: the next reading asks them by name, which the
store answers from memory, and reads them without an ask's `attempt` or a call's
`execution`, which nothing decides by there. Where the model that answered the
newest ask can continue from it (`Model.anchor`), the turn is sent only the
lines after that ask, and reads no further back (`{ anchored }`); it reads the
prose of only the lines it sends. A turn that finds it cannot continue from that
ask after all (another model, an archive since, a summary due, a refused anchor)
is read again whole. A pending transcript with no checkpoint, anchor or window
is its own context, and its turn reads it all. A runner reads a step's
transcript once a pass (`reading()`): its checks before the step (a stop, a
cancelled task, an answered call) judge the reading that `react()` then acts on,
unless a line has landed since. `usingOf()` and `openOf()` ask for the model
selection in force and the calls no result answers alone, and so do
`entryStatus()` for the status, `newestOf()` for the newest line, `saidOf()` for
what a transcript said last, `firstInput()` for what it was first told,
`firstRequest()` and `latestRequest()` for the line a run was started with and
the one it goes on with, and `receiptOf()` for the stop that says a run ended.
`transcriptWindow()` reads a bounded page for user interfaces:

```ts
import { graph } from '@yaks/graph'
import { modelDoc } from '@yaks/model'
import { ram } from '@yaks/ram'
import { sessionDoc, sessions, transcriptWindow } from '@yaks/session'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([sessionDoc, toolsDoc, modelDoc])
let g = graph({ storage: ram(vocab), vocab, plugins: [sessions()] })
await g.apply([
  { entity: { eid: 'session' }, session: {} },
  { entity: { eid: 'hello' }, entry: { session: 'session' } },
])

const newest = await transcriptWindow(g, 'session', { limit: 64 })
const around = await transcriptWindow(g, 'session', { anchor: 'hello' })
const oldest = await transcriptWindow(g, 'session', { edge: 'start' })
```

The result is `{ entries, before, after, total, offset }`. Limits count entries,
are clamped to 1–256, and default to 64. `before` names an entry, a page's
first, for the page ending just before it, so a reader pages back to the start.
An unknown anchor or one outside the fork prefix selects the newest page. A fork
never includes parent entries written after its `fork.from` boundary.
`transcriptPlan()` returns ordinary bounded graph queries; it is not a
transactionally frozen snapshot, so subscriptions must refresh it when
membership changes. `transcriptSegments()` describes ancestor ranges, and
`transcriptUsage()` reads the latest usage without transcript text. `before` and
`after` indicate unloaded neighbors. Pages remain in logical transcript order. A
plan reads entry positions first, then limits body reads to the selected ranges;
it can be used with `@yaks/api` subscriptions.

## Harness hooks

The `./cli` facet answers `UserPromptSubmit` context from its local transcript
without opening the graph, so it cannot wait behind a graph writer. An empty or
malformed hook without a session is also a local no-op. Other lifecycle events
and `--json` delegate to the graph's tool runner.

`yak hooks install` writes lifecycle hooks into a Claude-compatible settings
file (default `~/.claude/settings.json`), replacing an earlier install and
leaving every other entry alone. A harness runs each hook with the event as JSON
on stdin. The hooks post to the `yak serve` of the graph's config (`server`,
default the config's `port` and `hostname`, else `http://127.0.0.1:8787`), and
the install also connects Claude Code to the graph through
`yak mcp --host <server>`. This local client expands opted-in `@path` arguments
before sending their values to `/mcp`; the HTTP server reads no caller-named
path. Start `yak serve` for the graph to answer the hooks and tool calls.

| Event                       | Command                        | Effect                                                                           |
| --------------------------- | ------------------------------ | -------------------------------------------------------------------------------- |
| SessionStart, SubagentStart | `yak session context --hook -` | creates the session under the harness's id; prints its claims                    |
| UserPromptSubmit            | `yak session context --hook -` | one timing line: prompt sent (or observed at hook time) and previous reply ended |
| SessionEnd                  | `yak session wrap --hook -`    | releases the session's claims, except the task a managed run is parked on        |

SessionStart, SubagentStart, UserPromptSubmit and SessionEnd first post their
JSON input to `POST /session/hook` using a small shell/curl command. The server
runs the same tool and renders the same answer as the CLI; start events return
it in `hookSpecificOutput.additionalContext`. A failed request (including a
server that is down) retries the command shown above with the original input.
Partial HTTP responses are discarded before retrying, and a failed fallback
exits successfully. Requests have a two-second limit and local connection
attempts a 100 ms limit.

Claude Code's
[hook type support](https://code.claude.com/docs/en/hooks#prompt-based-hooks)
excludes SessionStart from HTTP hooks, though HTTP response JSON supports
additionalContext. Keeping a command wrapper also gives all three lifecycle
events their local fallback.

When the prompt hook falls back, its CLI reports transport failures, including
the curl deadline, to the configured tracker spool. It reads `transcript_path`
locally and prints plain stdout, which Claude Code adds as context on exit 0.
Its documented input has no sent timestamp: a matching queued submission (or
`prompt_id` already in the transcript) supplies one; otherwise the line says
**Prompt observed** at hook time, not an invented send time. The previous reply
uses a main-thread assistant `end_turn` timestamp, never a tool call or a
subagent. Reads are bounded to the last 1 MiB; unavailable times say `unknown`.
A missing/unreadable transcript or unavailable graph means the hook can add only
the timing it can read. The fallback exits successfully and Claude Code gives
the whole hook five seconds. See Claude Code's
[hook input and output reference](https://code.claude.com/docs/en/hooks#userpromptsubmit).

It also writes a PostToolUse HTTP hook posting each tool call to the server's
hook door, `POST /session/hook` (`@yaks/session/routes`; `server` names the
`yak serve`). A harness runs its subagents and forks under the session's own id,
and only the hook event says which context a call came from (Claude Code's
`agent_id`). So the door answers a call from the session's own line of work with
what the bus owes the session, as the context the harness adds after the call,
and a subagent's with nothing. The first event, a subagent's too, marks the
session `hooked{}`, and from then on the bus says nothing beside a tool reply to
it, since a tool call cannot say which context made it.

A Stop HTTP hook posts the end of each turn to the same door. A line owed then,
such as a person's comment written while the agent wrote its last answer, blocks
the stop (`decision: "block"`) with the lines as its reason, which the harness
gives the agent as its next turn; with nothing owed the turn ends. A `claude -p`
run would otherwise end without hearing it, and a comment on a task it holds is
said to nobody else.

A PreToolUse HTTP hook on MCP tools (`mcp__.*`) posts to the same door before
each call, which remembers the session or subagent making it under the call's
id, so the MCP door writes as that run (see "Identity and HTTP attribution").

The hook door speaks only after a tool call or at a turn's end, so an agent at
rest hears nothing there. To be woken, its own context runs the listener as a
background command that ends once it has said something; the harness then wakes
the agent with that output, and the agent runs it again:

```sh
yak session listen --session "$CLAUDE_CODE_SESSION_ID" --once
```

A wake costs the agent a read of its whole context, so one wake carries all that
is waiting. After each line the listener stays up through a quiet window
(`--quiet`, 5 seconds) and ends when nothing new came in it, at most six windows
after its first line. Each line is the item whole, so reading it takes no second
command, and a knock left at two addresses the session hears (itself and its
project) is one line.

A listened line counts as heard once printed, so the command's output goes
straight to the harness, never to a file another loop watches.

## The Claude Code plugin

`plugins/yak` packages the same hooks and the graph's MCP connection as a Claude
Code plugin, `yak@yak`, from the marketplace at the repository's root:

```sh
claude plugin marketplace add yak-sh/yak
claude plugin install yak@yak
yak hooks install
```

Its hooks are the ones above (`pluginHooks`), every one a command, since a
plugin's option reaches a command's environment (`CLAUDE_PLUGIN_OPTION_SERVER`)
and not an HTTP hook's URL. The option is the plugin's `server`, by default
`http://127.0.0.1:8787`. `yak hooks install` on an account that runs the plugin
sets it to this graph's server, takes out the hooks and MCP server an earlier
install wrote by hand, and writes the status line, which no plugin can.

**The status line.** Claude Code hands the line its session's model, context and
plan limits; the line posts them to `POST /session/status`
(`@yaks/session/statusline`), which keeps the limits as the account's
`rate_limit` rows, written only where a reading moved, and answers each plan's
room, this session's plan first:

```
Opus 5.5 ctx 42% │ claude-work 5h 8% (90m) · wk 60% │ codex wk 70%
```

A plan is an account, named by its directory; each window says what is left, and
when it resets where less than a tenth is. An install leaves a status line of
the person's own as it is.

**`/yak:continue`.** The prompt hook answers it before Claude Code asks its
model anything, so it works when that model's plan is spent: the door blocks the
prompt and Claude Code shows the answer (`@yaks/session/continue`).

| Typed                                    | Does                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/yak:continue [provider/]model [words]` | hands this conversation to that model in place (`session_send`), from the words or "Continue." |
| `/yak:continue S-12`                     | writes S-12 into this account for `/resume` (`session_open`)                                   |
| `/yak:continue`                          | how to use it, and each plan's room                                                            |

**Opening a session in Claude Code.** `yak session open S-12 --in claude` writes
the session's conversation as Claude Code's own transcript, under the session's
id, so `claude --resume <id>` (or `/resume <id>`) continues it. Claude Code
resumes a transcript it did not write, other harnesses' tool calls included, as
long as each line has its shape. Into a file Claude Code already keeps of the
session goes only what was said since its last line; any other session gets a
new file in `cwd`'s projects holding all of it. The lines end with the note any
model gets when it takes over another harness's conversation. Each written line
names its entry (`yak.entry`), and the Claude Code reader skips such a line,
while what Claude Code appends after them is read into the same session. A
session another model took over here is still read from its Claude Code file:
only a run @yaks/spawn launched (`process`) is read from its own stream instead.

## Transcripts from outside

A session a harness runs outside this package's daemon is read into the graph
from the harness's own log, by one importer (`@yaks/session/tail`). A reader
(`claude`, `codex`, `codexRollout`, `grok`, `antigravity`) says what each line
of a format means, and `pull()` writes it: what a person typed (an input, signed
by them, and the session marked `operator`), what the harness put in front of
the model (`notice`), what the model said and thought, and each tool call with
its result. A call arrives held by the session (`execution{state, by}`), so no
tool runner here runs it again, and keeps the name it was called by
(`call.name`): a provider that continues the conversation is not served that
harness's tools. Tool arguments and output pass through `scrub()`, which redacts
the shapes a credential takes.

Each file read is a @yaks/file `file{path, root}` on the volume that holds it,
and every entry read from it wears the line it came from, `lines{file, start}`.
The file carries `transcript{session, consumed, version, finished}`, which says
how many of its lines have been read, which is where a resume starts: a line
that made no entry, or whose entries were deleted since, is not read again.
Entry IDs are derived from the session, the line and the place in it, so a line
read twice writes nothing new. A harness can write one session's id into two
files; the session's first file (`session.transcript`) keeps those IDs, and an
entry of any other file names that file's path too, so the two never collide.
Each entry is dated when the harness wrote it.

`@yaks/spawn` follows a managed run's stdout with it. The
`@yaks/session/service` duty follows Claude Code's transcript files,
`<project>/<session>.jsonl` under its projects directory, and Codex rollouts,
`YYYY/MM/DD/rollout-<date>-<thread>.jsonl` under its sessions directory: one
written to in the last `full` milliseconds is read as it grows, at full depth,
and an older one is read in lazily, one per pass, its prose and provider/model
selections. A look reserves its first bounded slice for the pending source least
recently read, including old backfill, so growing tails cannot starve other
files. Cold parents precede their subagents. The remaining budget reads open
tails least behind first, then unopened recent files newest first, each for a
slice (`SLICE`, 100 ms) until its budget (`BUDGET`, a second) is spent. It skips
a managed run, whose transcript asks a provider for it (`using{provider}`). A
subagent's transcript, `<session>/subagents/agent-<id>.jsonl`, is read the same
way (`subagent`, the reader whose lines are all side conversations) into a
session of its own: `session{id}` the agent id, its eid
`sessionEid(id, parent)`, and `spawned{parent, call}` naming the session that
started it and, from the `agent-<id>.meta.json` beside it, the call that did. A
Claude Code compaction summary becomes a checkpoint in the transcript; a native
continuation starts there.

Codex rollouts use `codexRollout`; managed `codex exec --json` output uses
`codex`. Rollouts keep each response item once, omitting its event notification
mirror. Injected instructions and inter-agent messages are notices, model prose
is output, and tool results name their calls by `call_id`. A child's thread UUID
stays its identity even when its rollout carries inherited metadata; it names
its parent with `spawned{parent}`. Imported model selections name the Codex CLI
provider through `using{provider, model, effort}`. The rollout file is the
source record. Compressed `.jsonl.zst` archives stream through the same
importer; `zstd` must be installed on the host. Each pull reads one decoded
chunk and shares the duty's time budget. `transcript{version, finished}` records
the source file's size and modification time and the version whose decoder
reached successful EOF. A restart resumes incomplete archives by skipping
consumed lines; completed unchanged archives do no decoding. Changed source
versions restart their cursor. Compressing a plain rollout makes another file,
`X.jsonl.zst` beside `X.jsonl`: the first tail on it takes over the plain file's
transcript, and the session's `session.transcript` where it named the plain
file, so reading resumes at the same line and entry identities hold. A failed
archive retries after a minute while the other files progress.

The Codex Mac app writes the same rollouts under the same `CODEX_HOME` as the
CLI, so its threads are read as the CLI's are.

Grok Build keeps each session's model history as
`<GROK_HOME>/sessions/<percent-encoded cwd>/<session>/chat_history.jsonl`, one
`{type, content}` row per line, read by `grok`. An assistant row names its model
(`model_id`) and its calls (`tool_calls`, each `{id, name, arguments}` with the
arguments a JSON string), and a `tool_result` names its call by `tool_call_id`.
Reasoning that is only `encrypted_content` is left out, and the rows carry no
time. The session's `updates.jsonl` streams the same turns as Agent Client
Protocol chunks; the history holds each message whole, so it is the one read.

The Antigravity CLI (`agy`) keeps each conversation's steps as
`~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript_full.jsonl`
(`transcript.jsonl`, whose long fields are cut, where an older version kept only
that), one `{step_index, source, type, status, created_at, content}` per line,
read by `antigravity`. A `PLANNER_RESPONSE` carries the model's words, its
`thinking` and its calls (`tool_calls`, `{name, args}` with no id), and each
call's outcome is the `GENERIC` step after it, in call order. A call is named by
the step that answers it (`step-<n>`), and that step names its call too, so a
result always has the call it answers. The desktop app's `~/.gemini/antigravity`
is another layout, and is not read.

Both formats are copied from what others saw these CLIs write, not from a
published schema, and the fixtures in grok_antigravity_test.ts follow them: a
version that writes another shape reads as nothing, and the fix is the reader.

The duty scans sessions one at a time, starting another scan an hour after the
last finishes. `stale()` yields pages of at most 50 imported entry identities
from sessions whose newest entry is older than `full`, checking that age before
each page. `strip()` deletes one page between looks: calls, results, thoughts,
notices and a turn's ending go; what a person typed and what the model said
stay. Provider/model selections and compaction summaries stay too, so an older
transcript can still resume, and so does an entry that records what a turn cost,
since the session's cost is their sum.

| Option  | Default | Meaning                                                 |
| ------- | ------- | ------------------------------------------------------- |
| `every` | `1000`  | milliseconds between looks                              |
| `homes` | none    | more account directories to read, beside the ones found |
| `find`  | `true`  | whether accounts are found on their own                 |
| `full`  | 14 days | how long a session keeps its full depth                 |

An **account** is a directory a CLI keeps one sign-in and its transcripts in
(@yaks/model `ACCOUNTS`): Claude Code's `CLAUDE_CONFIG_DIR` (its `projects`),
Codex's `CODEX_HOME` and Grok's `GROK_HOME` (their `sessions`), and the
Antigravity CLI's `~/.gemini/antigravity-cli` (its `brain`). Someone with
several accounts keeps each in a directory of its own, so the duty reads every
account it finds (`homes` in ./files.ts): the ones `yak serve`'s environment
names, else `~/.claude`, `~/.codex`, `~/.grok` and `~/.gemini/antigravity-cli`;
every `~/.claude*`, `~/.codex*` and `~/.grok*` directory holding transcripts;
and each one the `homes` option lists, known by its name, else as Claude Code's
by its `projects`, Antigravity's by its `brain` and Codex's by its `sessions`.
They are found again as often as transcripts are listed. Each is an
`account{home, provider}` row (@yaks/model), and each transcript keeps its
account: a Codex rollout's plan readings are that account's `rate_limit` rows,
as are those a `claude -p` run reports in its stream (`rate_limit_event`), and
@yaks/spend bills a request to the account whose directory holds its transcript.
`moveThread(from, to, thread)` moves a thread's transcript into another
account's, at the same place, so the CLI signed in there carries it on.

## Identity and HTTP attribution

<a id="one-id-means-one-run"></a>

A session written under an alias with the harness's own id for it
(`session{id}`) is the entity `sessionEid(id)` names: the id itself where it is
a uuid, as Claude Code's session ids and Codex's thread ids are, and otherwise
an eid derived from it. Whoever holds a Claude session id can read that session
by it, and the hook and the importer that both create it land on one entity. A
managed run's session is written first under an eid of its own, which
`@yaks/spawn` hands Claude Code as its `--session-id`.

`sessionFor()` resolves an entity ID, a human-readable session ID, or a harness
session ID to the same entity. `speaking()` returns the actor a session writes
as: `by` the actor it works as (`actorOf()`), and `via` the session itself. The
actor is the session's persona, else the actor it names (`session.actor`), else
the project it is filed in, else whatever the session that spawned it works as,
so a subagent works as the persona it runs under. A session with no persona
anywhere up its line should be rare. A session is never an actor: one that works
as nobody leaves `by` unsaid.

`standIn()` (`@yaks/session/who`) keeps the session standing here for a
conversation held in another store and reached through a door such as a tunnel:
`session{door, persona, source}`, its eid derived from the door and the
conversation's id, so every request from one conversation speaks through one
session and none of them names one of this graph's own runs. It answers the
actor such a request writes as. That actor is the door's word, so a write
through a session holding `door` names nobody else as the one a mark is by: the
plugin's `authorize` hook (`attributing`) drops a `$decider` from it, and a
decision answered through a tunnel is `decided.by` the caller's persona, whoever
the answer named.

The `@yaks/session/graph` entry point exports `authenticate()`, for every door
over the graph. It looks up the session for an announced tool call or a known
Codex thread before falling back to the request's `x-via` header. Claude Code
runs one MCP connection for a session and all its subagents, so before each MCP
tool call its `PreToolUse` hook posts the call's id with the session and
subagent making it, and the call itself carries that id in its `_meta`
(`claudecode/toolUseId`). A subagent the graph has not met is written then,
spawned by its session, and so is one the harness's `SubagentStart` hook
reports. The hook stores `announced{call, session}` in the graph, so the MCP
request keeps its caller across serving processes and restarts. The result's
hook removes the pairing; abandoned pairings stay until removed.

Codex sends the calling thread's id in each MCP tool call's `_meta.threadId`.
The graph matches it to `session.id` and stamps writes with the session's
persona in `by` and the session's entity ID in `via`. `_meta.sessionId` can name
another thread and is not used for attribution. Applications enforce access
separately.

<a id="appending-entries"></a>

Explicit sequence positions are supported for imports. Fractional and occupied
positions are rejected, while retrying an existing entry ID preserves its
position. Passive notices do not wake a settled session; the `notice` tool
appends them without requiring a sequence number. Direct `g.apply` calls can
also omit `entry.seq` when additional components are needed.

## Exports

The main module exports:

- vocabulary and constants: `sessionDoc`, `SESSION`, `CLAIM`, `CONFLICT`,
  `ENTRY`, and the other transcript component names;
- graph integration: `sessions()`, `leasing()`, `naming`, `auditing()`,
  `reapLeases()`, and `staleLeases()`;
- execution: `react()`, `settle()`, `running()`, `admitNext()`, `transcript()`,
  `sessionTools()`, and the provider lookups `offers()`, `providerResolver()`
  and `answers()`;
- parking: `wake()`, `unlinked()`, `rouse()`, `waits()`, `unanswered()`,
  `told()`, `requested()`, `resting()` and `cleanEnd()`;
- inspection: `statusOf()`, `kindOf()`, `textOf()`, `ordered()`,
  `sessionDerived`, `statusComputed`, and the bounded transcript functions;
- identity and rendering: `sessionFor()`, `sessionEid()`, `speaking()`,
  `where()`, and `sessionViews`, the portable transcript renderers;
- harness readers: `claude`, `subagent`, `codex`, `codexRollout`, `readers`, and
  `scrub()`;
- error types including `Bounced`, `Unnamed`, and `UnknownSession`.

Additional entry points are `@yaks/session/vocab`, `/graph` (with
`authenticate`), `/tools`, `/cli` (local context hooks), `/views`, `/service`
(the duty that reads transcripts), `/tail` (the importer) and `/transcript`
(`transcript()` alone, for a reader that runs no session). `/accounts` is the
account picker for a CLI that keeps several accounts on this machine
(`account{home, provider, offered}`): `offered()` and `best()` choose by weekly
pace, five-hour use and sessions already assigned (@yaks/model `freest`). The
account a person's live session runs on (`reserved()`) is the operator's,
whichever directory that is: it is left to them while another has room, and
never given a run over its weekly pace. Nothing automatic starts on any account
over its weekly pace; only realtime work (`using{realtime}`, a person waiting)
may, never past a limit, and a step continuing its request may tip a few points
over to finish, told so on its meter line. Spawned runs (@yaks/spawn) and native
sessions both ask it: a native step on such a CLI takes its account from
`accountUsing()` (react's `Deps.account`), which writes it into the ask's
`using{account}` so the session keeps it, and so does every other request a
host's CLI provider is asked (@yaks/model `Lent.signIn`). An account withdrawn
from runs (`account{offered: false}`, as the operator's own `~/.claude` is) is
never given one: where no offered account has room, the step is refused as a
spent plan rather than signed in with the CLI's own login, and the session moves
on to another provider with room. `/views` is `views`, the portable renderers;
`joined`, which entries make the lines of a conversation (a result joins the
call it answers); `conversationKinds`, loaded when asked for;
`conversationViews`, a session's `Conversation` view, which asks for its
entries, draws each line by those kinds and hands them to @yaks/ux's
`Conversation`, which follows its reader; and `inspectViews`, how the inspector
(@yaks/inspect) draws an entry and a session: an entry as a turn of its
conversation (`Inspect.Turn`), the turns either side of it
(`Inspect.Conversation`, what a belief citing the entry shows), the entry's page
inside its conversation, and a session's page with its status, brief and latest
turns.

`/conversation` draws a conversation's lines with @yaks/ui: a person's words, a
reply, a tool call as one step that opens on what it asked for and what came
back, a failure, and a stop, with the files that came with a line: `files`, each
a `Filed` (a picture as itself, any other file as its kind, name and size, with
a remove button where a box holds it to send). Each is a `Kind`, a
`Conversation.Line` registration (@yaks/render) that matches on which components
an entry wears, so it selects the same under any vocabulary.
`draw(registry, entry, beside)` draws an entry by the most specific kind, and a
kind that returns `undefined` passes the entry to the next best. A host with
rows of its own puts its kinds ahead of `kinds` in its own registry; the
Operator's chat on yaks.app does (packages/platform/operator-draw.ts). A
**host** is the process that opened the graph; effects and tools receive its
graph and, where needed, its process entity ID.

<a id="what-is-deliberately-not-here"></a>
<a id="compatibility"></a>

The main package runs in Deno, Node, browsers, and Cloudflare Workers. Process
execution belongs to `@yaks/process`; command-line agent execution belongs to
`@yaks/spawn`.

## Watching a task

A task's watchers hear it change. They are the session that filed it, the
session holding its claim (a run spawned on it takes one), the people who
commented on it, and each actor a `subscription` (@yaks/notify) has watching it,
which is how a session asks to watch; an actor muting it hears nothing. When the
task is completed, cancelled, answered or reopened, or someone comments on it,
`session_watch` knocks each watcher once:

```text
knock K-9 at S-4: T-8 completed by Jeff: Give the Worker a token
```

A knock about a comment carries the comment's words whole, so its reader needs
no second command to read it.

A session whose own words name a task watches it by mention: an id in its
output, in a comment written through it, or in a brief it hands another agent
(the session plugin writes a `subscription` in mode `mention` in the batch that
carries the words, once, and never over one the session already holds). Reading
a task, or being told its id, watches nothing. A session watching by mention
hears the task's state, not its traffic: the task completed, cancelled, answered
or reopened, and a person's own comment on it, while the session can hear. So an
ask an operator lists for a person reaches it the moment the person does it, and
an agent's comment on a task named in passing wakes nobody.

A watcher's session is knocked while it can hear. Once it is over, the knock
goes to its project's operator (the live session a person opened for that
project or for one it is filed under, the one that spoke last), else to the
project. A person's comment, which reaches the filer and the holder as a comment
already, knocks neither of them. His comment on an open task that is not blocked
is taken up by a session at work on it
([a comment starts a session](#a-comment-starts-a-session)), so a watcher that
is over passes that knock to nobody: the operator is not asked to relay it.

A writer is never knocked about its own write, and its subagents write for it: a
subagent runs inside its parent's process and hands back what it did as the
result of the parent's own call, so a change written through one knocks no
session up its line (`writers`). A helper writes in its operator's place
([an operator's helper](#an-operators-helper)), so what it writes knocks neither
that operator nor the project it helps or one filed under it: such a knock would
be routine, and start the next helper on the work the first one just did.

A mark that names nobody who made it, no `by` and no `via`, records an act in
another store at that store's time: @yaks/heal closes a bug's task with the
tracker's resolution or archival. That store tells of the act (the bug's
letters, and its fixer's own report), so the mark knocks nobody.

One event is one knock. A managed run that ends leaves its whole report as a
comment on its task that knocks whoever started it, or the nearest session up
that one's line once it is over (`reported`, which @yaks/spawn's completion
writes by). The session that receipt knocks is knocked neither for the comment a
second time nor for the run completing or cancelling the task a little earlier.
The receipt is said with where the task stands:

```text
knock K-12 on T-8 (done) from S-6: S-6 — exited 0 Landed 3f9f64d. The Worker has its token.
```

`knocks(graph, eid)` returns the knocks a change owes, and
[`watch_test.ts`](./watch_test.ts) runs each case through the effect. A knock
says whose act it tells in `knock.from` (@yaks/notify): the actor who finished
the task or wrote the comment.

## An operator's helper

An operator's session carries its whole context, and waking it costs a read of
all of it. A project wearing `helper{persona, grade, effort}` has what is
addressed to its operator taken by a **helper** instead: a session of its own
wearing `persona`, whose context holds only what was waiting.

**Routine** is what is addressed to the operator and is not the operator's own:

| Addressed to the operator                                                                                                                                                            | The operator's own, never routine                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| a knock at the project, at a project filed under it at any depth, or at a session a person opened (`session.operator`) wearing a persona homed there                                 | a person's act or words: `knock.from`, else the knock's writer, wears `person`; a letter's `mail.from` is a person's `email.address` |
| a letter that arrived for one of those projects or for an address filed under one, unless it answers a letter another session wrote that is not over (that session hears the answer) | a hand-up: a knock written through a helper's session, a lander (`lands`), or a session opened on a topic (`session.topic`)          |
|                                                                                                                                                                                      | a person's words relayed: a letter at an address wearing `relay`, from a writer @yaks/mail vouched for                               |

yaks.app sends each person's feedback, test accounts' included, to
`feedback@bot.yak.sh`. The box files that address under the yaks.app project.
Its helper answers in the support thread, which the letter identifies.

The rule runs in the write that leaves the knock or letter (`routing`, a
`precondition` hook in [`routine.ts`](./routine.ts)) and marks a routine one
`routine{project}`. No listener says a marked item to any session, so the
operator's session is woken only by a person's mail, comment, text or answer, a
hand-up, or a progress knock from a worker it started. A worker's knock about a
task goes to its parent directly. An exit report carries a comment on the task
and goes through the helper.

`session_help` runs after that commit ([`help.ts`](./help.ts)). When no helper
of the project is at work, it writes one session, `helping{project}` and
`native{}`, wearing the helper's persona. Its first input says whose place it
takes and how to hand up, then each waiting item whole, as a listener would say
it. The same write marks each item `notified`, `via` the helper. That input
carries `using{grade, work, effort}`, and the native harness chooses a model
from the eligible subscriptions. Outside words reach a helper, so it runs
isolated, with reads and `session_handup` in place of the box's shell and keys
([@yaks/harness](../harness/README.md#sessions-outside-words-start)), never
under an outside CLI. It carries no `spawned` link, so its ending is told by
this rule and not delivered to the operator as a child's. How each kind of item
is handled is the persona's to say.

One helper is at work at a time, and it takes everything waiting, so a storm of
bugs is one helper's batch. What arrives while it works waits for its end, which
asks again: a managed helper's `exit`, or a native one's transcript settling,
failing or stopping. Two workers that race to start one hold a waiting item in
common, and the guard on its `notified` lets one write through.

A helper hands up what needs the operator's judgment or a person with
`yak session handup <id> "<one line>"` (`session_handup`): a knock at the
operator written through the helper, which the rule leaves unmarked. The knock
names the entity it concerns in `knock.about`, and its line starts with that
entity's id. With no operator's session able to hear, it waits at the project
for the next one a person opens.

The session that stays on a topic (see Standing duties) is no helper, and hands
up with the same tool: its project is the home of the persona it wears. That
knock is all of its writing that reaches another session. Such sessions do not
message each other or the operator, and what needs a person is a decision or a
task assigned to them, not a hand-up. The same line from any other session is an
ordinary knock at the operator, and so routine.

A helper that does not finish gives back everything it took: one that exited
with anything but 0 or whose transcript failed (refused before its first turn,
say), and one the next routine item asks to stop before starting another,
because its transcript gained no entry for 5 minutes (`QUIET`) or it had worked
for 30 (`LIMIT`). A helper owed a turn that has not begun is waiting for an
account with room: it keeps what it took, and the wait counts toward neither.
The stop is an entry on a native helper's transcript, so it takes no further
turn. Each item it took loses `routine` and `notified`, so the operator's
session hears it whole, as it would with no helper, and one more hand-up says
why, with the helper's last words or its refusal and the items it gave back,
each with the task it concerns (`K-4 (T-9)`). A run that has said its last words
can linger for good on a background command it started, and everything behind it
would wait. A helper's own ending knocks nobody (`reported`), and a run it
started that ends after it knocks the operator, where it is routine again.

A run's ending and a task's mark are routine to read, not to hear of. When a
helper exits, each task it took an exited run's report or a mark for reaches the
session that was knocked (else the operator) as one line: the task, its verdict
as the helper leaves it, and the report's id, as in
`T-12 done: Fix the gate (report #054d79a6d0)`. The verdict is `done` or
`cancelled` from the task's status, `stopped` for a run somebody asked to stop
(`session_stop`), `ended early` for one that otherwise did not exit 0, and
otherwise `not ready`. A stopped run's report says so before its exit code, as
in `S-6 — asked to stop, exited 143`: its signal is the stop it was asked for,
not a crash, and nothing restarts it. A comment on a task is talk, not a change,
and stays the helper's: its knock's `about` is the comment, a mark's the task.

The helpers' trail is one query, newest first:

```sh
yak graph query '.helping.project=P-1&.order=-created.at&.limit=20&.fields=created.at,session.status,exit.code,brief.text'
```

`yak session peek <helper>` reads one, `.created.via=<helper>` lists what it
wrote, and `.routine&.notified.via=<helper>` what it took. Removing `helper`
from the project gives what is still waiting back to the operator.
[`help_test.ts`](./help_test.ts) runs each case through the rule and the effect.

## Texts back

A text that arrives (@yaks/phone's `text`) back to the number a session texted
from knocks that session while it can hear, else its project's operator, else
the project, as a watcher's knock is routed. A text from a number no session
texted goes the same way to the project the number it reached is filed under
(`filed.project` on the entity wearing that `phone{number}`). `session_texted`
knocks once per text ([`texted_test.ts`](./texted_test.ts)), and the knock names
the entity wearing the sender's number in `knock.from`, so a person's text is
never a helper's.

## Standing duties

A standing duty is a wake aimed at who is to do it (@yaks/wake's
`wake{every, target, note}`, written by `wake_new`). Each time the box's clock
fires it, `session_woken` knocks once with the note
([`woken_test.ts`](./woken_test.ts)). For a cron schedule, the knock includes
the weekday and date of the firing in the schedule's time zone.

- **Aimed at a persona**, it knocks the persona's operator, else its project,
  where the knock waits for the next session at work. Shep's morning standup is
  `wake{every: '0 7 * * * America/Detroit', target: <Shep>, note}`, the owner's
  morning in his time zone.
- **Aimed at a topic**, it knocks the session opened on that topic
  (`session.topic`, [@yaks/topic](../topic)) that has not ended or stopped, the
  one opened first where several have not (`attending`). One whose last turn
  failed still attends: a failed transcript hears what is said to it by name, a
  knock at it or a letter delivered to it, and that opens its next turn. A goal
  or a project that is its own topic is aimed at directly. Such a session is
  opened by an agent, so it is no operator.

A wake with a note never fails silently. Where none of those finds anyone, such
as a task or a topic no session was opened on, the knock goes to the session
holding what the wake is aimed at, else its project's operator (else its
project), else whoever set the wake, and says why. With none of those it is left
on the target (on the wake, where the target is a session, so it stays over),
saying nobody heard it. A timer with no note knocks nobody, and a wake set for a
person (`wake.for`) is delivered by the scheduler that runs as them.

A wake still to fire keeps the session it reaches from being marked over
(`awaited`, below), so a session that stays on a topic rests between daily turns
and is still the one its wake finds, while a run that once answered a question
about the topic ends after its two quiet hours.

### Plan capacity

Use `session_pause` with `until` and `note` to pause your own session until a
known plan reset. An ordinary wake schedules a reminder without pausing intake.
While paused, addressed knocks, comments and mail remain unnotified. The reset
adds the resume note and releases the wait together. The bus delivers the note
and the waiting items in one batch. Stopping the session cancels its reset. A
managed run cut off by its provider still notifies its operator at the reset
instead of automatically starting another run.

## A comment starts a session

A person's comment on an open task that no live session holds starts a session
on that task, with the comment as its first input. The person is whoever
`created.by` names, wearing `person`, writing through no session.

Whether a start is owed is settled in the comment's own commit, by the match
`session_start` declares in the vocabulary: the comment is not yet said to
anyone, and its task is open, not `blocked{on, since}`, and unclaimed or claimed
by a session with `session.ended`. An agent's comment owes none. A comment
committed before the effect was declared owes none either, and nothing looks
back for one.

The run is one write, guarded by what the commit saw: the session
(`session{persona, source, operator: false}`, `native{}`, `filed{project}`), its
claim on the task, the input that asks its model for a turn, and `notified` on
the comment. A comment someone heard meanwhile, or a task closed, blocked or
taken meanwhile, starts nothing. `session.source` names the comment. The input
is the bus's line for the comment, then a request to reply first with a comment
on the task, so its writer sees it was picked up.

From that write on the task is held, so his next comment reaches the same
session as an input ([claimed-work comments](#claimed-work-comments)) and owes
no second start. Such a comment is for the session at work and nobody else: it
does not follow the session that filed the task, and it is not held for the
project.

At most two sessions started this way are at work (mid-turn) at once; the host
sets the number (`starting`'s `limit`, the harness plugin's `starts`). A start
past it keeps its run and waits in the pool, asking again every ten seconds. The
host also says what a session on a task opens with (`opening`): the harness
gives the common persona of the task's lineage, and the model the task's project
says its work runs on, `using{provider, model}` on the project, or its own
default model where the project names none. [`start_test.ts`](./start_test.ts)
runs each case through the commit, the pool and the bus.

## Claimed-work comments

A person's comment on a record a session holds a claim on reaches that session:
a native transcript gets it as an input, once, and an outside harness hears it
from `yak session listen`, at its hook door, or beside its next tool reply. A
person's comment is one whose own `created.via` is not a session.

An agent's comment on a claimed record reaches an outside session only, never a
native transcript, which its inputs wake for a model turn. A comment at a
session itself stays a message in its thread, and no bus delivers it.

```sh
yak claim take <task> --session <outside-session>
yak session listen --session <outside-session>
```

A native transcript is recognized by a `using` entry and no `process`.

## Words given from outside

A person's words that reach a session by a page, a channel or a conversation
tool are its next input, taken in by `take` (`@yaks/session/intake`). The input
says the item they came in (`intake{item}`, a request or letter), the channel
they came by and the framing said before them (`channel{name,
framing}`), and
the model chosen to answer them (`using`). The files sent with them are attached
to that item (`attachment{message}`, @yaks/blob). Words named by an item, or by
an id the caller gives them, are taken in once: given again, even at the same
moment, they write nothing, and neither does what the host writes beside them.
`conversation_start` and `conversation_send` (@yaks/harness) give theirs this
way, as yaks.app's Operator gives a person's requests.

What the machine's person said to an assistant somewhere else (ChatGPT,
Claude.ai) comes in at `POST /session/said` (`./said.ts`, among the routes),
`{id, conversation, client, words}`, from the host that heard it (@yaks/mcp
`Options.personSaid`) through the machine's tunnel as the person's own act. Only
a request whose writer is the configured person is taken. Each outside
conversation is a transcript of its own (`saidIn(conversation)`, titled "Said to
<client>"), holding only their words as entries by them with
`channel{name: 'connector'}`, each kept once by its id (`saidAs`). It wears no
persona and nothing runs it; recall (@yaks/memory/earlier) finds the words as it
finds anything the person typed here.

## Whose turn it is

Whether a turn is the listener's is decided the same way for every channel, a
group text, a chat room or a call (`@yaks/session/turn`). A channel says only
whether the words were said where others hear them and whether they were said to
the listener; `named(text, names)` tells it for a channel without mentions.
`cue({group, to})` is what the listener is told before them: in a group,
everyone reads its answer, and it answers only when the words are for it and
their speaker is done. Otherwise it answers `PASS` alone, which is kept in its
transcript and sent nowhere (`passes(text)`). A pause is not a turn.

## When the bus looks

The `@yaks/session/service` duty follows the graph's commits, its own and,
through the host's feed, every other process's (`follow` in
[`bus.ts`](./bus.ts)). A pass asks about what was written since the last one: a
written item alone, and a transcript entry's own session, which may have come to
work and so hear what its project holds. A claim, a session, a persona, a
process or a filing written asks about everything again, as the first pass does.
A quiet graph costs the bus no read. A host with no feed asks about everything
every second.

A native transcript answers its inputs with a model turn that reads its whole
context, so everything waiting for one is taken in one turn, as one wake of
`yak session listen --once` carries all that is waiting. What a session is owed
waits through the same quiet window (`QUIET` in [`listen.ts`](./listen.ts), 5
seconds; the duty's `quiet` option): it is said once nothing new was written for
that session in a window, at most six windows after the oldest of it, counted
from when each item was written (`ripe` in [`bus.ts`](./bus.ts)). So an item
that waited longer, held for a project or unheard through a restart, is said at
once. A session's lines are written in one batch, in the order their items were
written (`give`): one input for each item, one wake and one turn for them all.
An item another session was given meanwhile is left out of the batch.

The doors an outside session hears at (its hook and its tool replies) follow the
same commits through a ledger (`ledger` in [`bus.ts`](./bus.ts)): the unsaid
person-written comments and replies, by the creator of what each answers, and
the graph's projects, by the project each is filed under. Its first use reads
them all once; after that a door reads again only what was written since its
last use and what its own session is owed, never the unsaid history, and reads
the projects again only after a commit writes one. A host with no feed reads
everything at each door.

## Replies to a session's letters

A mailbox can wear `mail_route{from, session}` to deliver one verified
correspondent's letters directly. If a reply answers a letter sent by a live,
non-standing operator session wearing the configured session's persona, the
sending session receives it. Otherwise the operator holding the mailbox
project's unexpired lock receives it if live, or the configured session receives
it if no such operator holds the lock.

The letter records this recipient in `mail_session{session}`. The recipient can
hear it between turns, and the envelope, reply thread, and project mail task are
unchanged.

A letter without a direct route that answers one a session wrote
(`mail.reply_to` naming a letter whose `created.via` is that session) is that
session's: a native transcript gets it as input, and an outside harness hears it
from `yak session listen`, at its hook door, or beside its next tool reply when
it has no hook, once. The reply reaches the session wherever the far side sent
it, to the session's own address or to its project's. While that session may
still hear it, the reply waits for it unmarked, and a session resumed under the
same id hears it then.

Once the session that wrote the letter is over (its harness ended it, or its
transcript stopped or failed), a reply sent to a project is held for that
project: the next session of the project hears it, the same way and once. A
session's projects are the home of the persona it wears (`session.persona`,
@yaks/persona's `persona.home`) and every project filed under that home, at any
depth. A session that chose none wears the persona of the checkout it starts in:
its start hook says the directory, and `session_context` records the common
persona of the checkout holding it (@yaks/persona's `carried`), the one its
instruction files say. A session wearing no persona hears only its own replies.
A letter sent with `mail send --about <project>` goes out from the project's
address, so its answer is routed to the project (@yaks/mail). An entity wears
one address, so a project's other addresses are filed under it: a letter to an
entity wearing `email` with `filed.project` naming the project (hello@yaks.app,
filed under the platform's project) is held for the project the same way. Such a
letter is also filed as a task on the project's board (@yaks/mail `mail_task`),
so it stays in sight until it is answered after a session has heard it.

What is held for a project a person operates goes to its operator alone. A
project is operated when a session a person opened (`session.operator`) wears a
persona homed at it or at a project it is filed under, as Shep's is. The agents
it starts wear the same persona and hear only what is addressed to them, so the
platform's feedback reaches Shep rather than whichever agent calls a tool first.
While no operator can hear, the item stays held, and the next session a person
opens for the project hears it. Only a project nobody has ever operated gives
what is held for it to any session that works for it. A mark said at the hook
door or beside a tool reply names the session that heard it as `notified.via`,
as `yak session listen` does.

An operator session's `yak session listen` holds its projects' operator lock,
`operating{session, until}` on the project (./operating.ts), renewing it while
it listens; a lock nobody renews lapses after 30 minutes. The holder is the
project's operator: its knocks go there ahead of every other session, standing
or not. A second operator session that listens while the lock is held takes
nothing, and the two are each knocked once about the other.

When a listener takes over an expired lock from an ended session, the first
output identifies that session's latest compaction summary and gives a query for
the person's later messages in transcript order. Read those entries before
handling the new session's knocks and mail. If no summary was recorded, the
query starts at the beginning of the predecessor's transcript. Renewals and
takeovers from still-live sessions do not print this context.

A native operator marked `session{operator: true, standing}` hears its project's
news between turns. It stays open while quiet and, while no listener holds the
lock, takes precedence over other operator sessions for the project's new
knocks. Ordinary native sessions hear project news while working (`pending` or
`running`), and they wake between turns for items addressed to them. Outside
sessions hear news on their own calls.

Nothing starts a session for a held reply; it waits for one. A managed spawn in
the project's checkout, with the thread as its brief and the project's common
persona, is where that will plug in (./listen.ts), once sessions may be started
again (T-95308) and its provider, model and spend are chosen.

### Prompt context

Each prompt the harness submits reaches `POST /session/hook`, which answers with
the prompt's timing from the local transcript and, beside it,
[what its person said before](../memory/README.md#earlier-words-beside-a-prompt)
on the same subject: the configured `person`'s nearest earlier words, memories
and answered decisions, a line each. The recall gets `wait` ms (700 by default,
a plugin option). At the deadline the hook reports a timeout to the tracker and
answers with the reads that finished. With the server down,
`yak session context --hook -` prints the timing alone. Session-start context is
independent.

Claude Code records the hook's answer in the transcript. Session import keeps it
as a display-only notice with
`prompt_recall{person, at, ms,
attempted, words, memories, decisions, designs}`,
including empty answers. Read the latest notes with
`yak graph query '.prompt_recall .order=-prompt_recall.at .limit=30 .fields=entry,prompt_recall,content'`.
To import an already-read transcript's recall notes, pass the file to
[`recount()`](./tail.ts) with the `claude` reader. Older attachments supply
their text and quotation count. Only measured attempts enter the alert baseline.
The import duty compares the last 30 attempted recalls within a day against the
preceding samples from the past week, and reports a drop in a normally returned
kind to the tracker.

The person's words reach an agent through other doors too, and the same recall
(`recall` in [`recall.ts`](./recall.ts)) rides under each: a comment or letter
of theirs that the bus owes a session, said at the hook door, beside a tool
reply or as a native transcript's input, and the comment a session is started
on. Its subject is the item's words, and only what the person said before the
item was written is recalled. An item anyone else wrote arrives alone.
`yak session listen` prints one line an item and adds nothing to it.

### Connected work

An owner's connector can send app tool activity through their machine's tunnel.
Open `/session/activity` in the tunnel's `callers.connector.routes` alongside
`/session/said`. The receiving graph keeps the latest app step as
`connected_work{person, agent, app, target, call, scope, started, finished}` and
`brief{text}` on its session. A connection without a conversation id is shown as
connection activity for the app. Tool arguments and results stay at the
connector.

`yak session context <operator-session>` includes the owner's recent connected
work. Query an app's observed work and standing together with
`yak graph query '.connected_work.app=space/app .fields=connected_work,brief'`.
The standing describes the last observed tool call. After five minutes without
an observed finish it reads `unknown`.

### Request context

A runner projects explicit transcript inputs, admitted instructions and
source-bound media into model requests. `requestItems` supplies dynamic context
such as the available skill catalogue. Sending a request does not retrieve
historical quotations. Stored `input_context{items}` snapshots remain
inspectable and are excluded from model requests.
