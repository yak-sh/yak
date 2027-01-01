# @yaks/heal

`@yaks/heal` follows tracker bugs to file tasks and request fixer sessions for
them.

```sh
deno add jsr:@yaks/heal
```

## Terms

A **bug** is [@yaks/tracker's](../tracker/README.md): errors with the same
fault, open until resolved or archived. The **yak.sh graph** is the graph the
host opened, where the work is filed, and a **tracker** is a graph whose bugs
are followed. A bug's **task** is its work item in the yak.sh graph. A **fixer**
is a session asked to fix a bug. The **home project** is the project the config
names: tasks for bugs nobody else owns are filed under it.

## Reporting a failure

`actionable(message)`, from the root export, says whether a caught failure is
worth reporting. A known transient, such as a timeout or an HTTP 5xx, is not. It
is [@yaks/tools'](../tools/README.md) filter.

```ts
import { actionable } from '@yaks/heal'
import { equal } from '@yaks/testing'

equal(actionable('fetch timed out'), false)
equal(actionable('no such table: bug'), true)
```

## Stored data

- `task{}` + `doc{title, body}` + `filed{project, priority}` is the work item in
  the yak.sh graph. Its eid derives from the tracker bug's global eid. An
  `about{}` + `edge{from, to}` links the task to that bug; its body links to the
  tracker page. A platform bug's body adds that a failure in a person's app
  (`source: app`) is fixed in yaks.app only when yaks.app caused it, and its bug
  is archived with `bug_archive` and its reason when the app's own code did,
  which archives the platform's record and leaves the owner's. The count and
  stack belong to the tracker alone. Task titles and opening notices identify
  bugs by reference; report text stays in the tracker as evidence, not in the
  automatic work instructions.
- `fixer{bug, hits, deployed}` sits on a requested fixer session. `bug` is the
  tracker bug's global eid, kept across stores and deletion. `hits` and
  `deployed` record the report count and the latest yaks.app deployment time
  known when the fixer was prompted. Existing sessions with no receipt record
  both on their first settled reconciliation. Legacy fixers may still name their
  yak.sh bug tasks.
- `nofix{}` sits on a project. Its tasks start no fixer; on the home project
  (config `project`), no task starts one.

- `completed{resolved}` and `cancelled{archived}`, on a bug's task the follower
  closed, are when the tracker resolved or archived the bug.
- `blamed{session}` sits on a bug's task whose failure CI blamed on a commit
  that session landed.

`fixer.bug` is written by the host only.

## The fixer switch

The Sessions page offers an **Automatic fixers** switch when heal is configured.
It edits `nofix{}` on the configured home project, so every browser sees the
same choice and a restart keeps it. Off pauses new fixer starts and automatic
follow-up turns; existing sessions continue and manual sessions remain
available. Turning it on lets pending tracker bugs start again on the next
follower pass, under the usual cap and cooldown. Individual project mutes stay
in place. A configured `project` is needed to enable the switch. The read-only
`/heal/control` door (`@yaks/heal/routes`) exposes that project's eid and
nothing else, and `@yaks/heal/views` adds the switch to @yaks/inspect's Sessions
page.

```ts
import { routes } from '@yaks/heal/routes'
import { healDoc } from '@yaks/heal/vocab'
import { graph, mint } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { projectDoc } from '@yaks/project'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([kernelDoc, projectDoc, healDoc], [kernelKeywords])
let g = graph({ vocab, storage: ram(vocab) })
let project = mint()
await g.apply([{ entity: { eid: project }, project: {}, nofix: {} }])

let [door] = routes({ graph: g }, { project })
let answer = await door.handle(new Request('http://box/heal/control'))
equal(await answer.json(), { project })
```

## What happens

The `@yaks/heal/service` **follower** follows the open bugs (`.bug.status=open`)
of the configured tracker graphs through a headless
[client](../client/README.md) subscription on `/ws`, and of the platform tracker
on yaks.app, when `remote` names it, and of each space's tracker it lists
(`/changes`, one shared conditional read as the tracker says it moved, and every
30 seconds), through [tracker](../tracker/README.md)'s polled `./poll` watch,
the space trackers' polls sharing one thread, so an answer costs what its open
bugs cost, never every bug ever filed. A **pass** reconciles the bugs of each
followed tracker in turn: every open bug in a periodic pass, or only the bugs
whose answer moved. A bug that left an answer was resolved or archived, and the
pass reads it from that tracker by id with its marks; a periodic pass also reads
by id what yak.sh's open work is about (`about` edges from tasks neither
completed nor cancelled, leaving out what yak.sh itself describes, such as a
letter or a session), so a bug closed while no pass heard it, before a restart
say, still closes its work. The platform's bugs reach people, so each pass takes
them first, then each space's, then yak.sh's. A bug no fixer has had since it
opened takes a slot before one that has, so a fixer that fails again, or wakes
at each deploy, never keeps the rest waiting. Within each, a bug that reached a
person goes first, then yaks.app's own, then one of yak.sh's, such as a bench
(`hurts`, [`pressure.ts`](./pressure.ts)); then the one whose last fixer start
or prompt was longest ago, then the one open longest. After a restart no other
tracker's bug takes a fixer slot until the platform's first poll settles
(answered or failed, within a minute). The Worker has no page, so their tasks
link the bug's page on the first configured tracker web
(`/?.bug&side=yaks.app&bug=<eid>`), or with none name
`yak bug show <eid> --source yaks.app`. Its marks carry no precondition. The
tracker web role serves that query independently of intake. One process holds
the `@yaks/heal` service lease: the subscription and the serial fixer decisions
are a continuing duty, rather than work owed by a yak.sh commit to the effects
pool. Serve that role beside yak.sh's other worker roles, for example
`yak work --roles effects,@yaks/heal`.

For a bug without a task, one apply writes the task, its `about` edge and, when
the gates allow it, the fixer request. A bug whose opening names the session
whose work raised it (`during{session, entity}`,
[tracker](../tracker/README.md)) still gets a task of its own: the task that
work was on stays as it was, finished or not, since a regression is not the
feature. The opening goes to that session instead of the home project, naming
its task, asking it to fix it forward first, and carrying the resolve step:
while it is at work (process up or turn going on) as a knock. When main fails
CI, the monitor (`bench/ci.ts`) reruns the failing tests at landings back to the
last pass. Only a reproduced break names the landing session
(`during.kind: ci`). The knock includes the CI failure summary. If that session
is over and nobody stopped it, the opening is an input carrying the `using` its
last request carried (@yaks/session `handing`), which starts it again on the
provider, model and account it ran on. A report about something a session made
on yaks.app (`during.kind: made`, an Operator's `platform_bug` on a task,
message or app that session made with the `yak` CLI) goes to that session the
same way, at work or over, and asks one thing: whether it is its own test or a
fault. It archives the bug for a test, fixes a fault in its own change, and lets
go of the task for any other, which starts a fixer; so does ending its turn
without an answer. Any other opening names a session that only saw the failure
(a slow read during its hook), so an ended one is not started again, and one
that shows no work (no process, no turn pending, running or queued, as a hooked
session gone quiet) is not handed the bug at all: it goes to a fixer. Either way
the bug's task is claimed for it, so no fixer starts beside it while it is at
work or its next run is asked for. A new bug from an ended fixer waits for its
own fixer slot. A session that cannot be started again (one never given a
`using`, an outside harness's own) leaves the knock to the home project and the
work to a fixer. Once it comes to rest, its claim no longer holds the task, and
a fixer may take the work. An existing task linked by an `about` edge is reused,
the open one first, so a letter's task that names the bug
([@yaks/mail](../mail/README.md#a-letter-to-a-project-is-work)) is the bug's
work too and no second fix starts; its fixer is told to answer the letter as
well. Its brief names each support thread waiting on the task and how to answer
it; a letter that arrives later tells the running fixer the same. A letter's
task cancelled leaves the bug to a task of its own. A replay or another follower
reads the task and its claim and writes nothing while its fixer has work
outstanding. A pass reads its bugs' work together, so its reads do not grow with
its bugs: one read finds every bug's `about` edges, one reads their tasks, and
the first decision that needs fixer history reads it for every open bug. The
home project and `nofix` are read once a pass, and the running fixers once until
the pass requests a fixer. A bug whose work the pass writes reads its task and
fixers again. The request is a `session{operator, task}` with `fixer{bug}`, an
`entry{session}` with `content{body}` and `using{grade, work, effort}`, and a
`claim{session}` on the task. Fixers request the native harness default,
including an explicit model pin where configured. When the default names a tier,
the follower waits for a subscription account under its weekly pace before
requesting a fixer: a fixer is automatic work, never realtime
(`using{realtime}`), whoever met the bug. It checks again on each periodic pass.
The native harness selects the account at the ask. If capacity changes between
filing the request and asking the model, the follower retries the same fixer
when capacity returns. Anyone can write a bug's words, so the fixer runs
isolated: a sandbox holding a snapshot of the source, without yak.sh's shell,
keys or CLI
([@yaks/harness](../harness/README.md#sessions-outside-words-start)). It hands
its fix to a lander with `submit_patch`; the lander takes the task's claim and
does the steps below that need yak.sh, without a model where the host can check
the patch
([@yaks/harness](../harness/README.md#a-fixers-patch-lands-without-a-model)).
The entry identifies the task by id and gives the fixer's last step: once the
fix is live, resolve the bug with its explanation through `cli`'s `bug resolve`,
which the tracker requires of every resolution
([tracker](../tracker/README.md#resolving-a-bug)). Its instructions name the
authoritative tracker and require a `bug show` readback there. Both commands
remove inherited `YAKS_HOST` defensively for bare `yak`, while preserving the
configured `cli` and config; an explicit `--config` already selects its graph.
Only the platform tracker uses `--source yaks.app`; resolving the same bug in
another tracker does not complete the authoritative tracker's work.

Heal files a bug's task without `low_risk`: a culprit or a source spot says
where to look, not what is wrong, so a new bug's first fixer takes the default
route. Whoever confirms the cause, and sees that a fix in one package with a
focused test is what remains, marks the task `low_risk`; a fixer that ends
without finishing is told to. Heal takes the mark off a bug a person waits on, a
regression, a CI failure and a store failure. A marked task's next new fixer is
then a small model on trial (@yaks/session `cheaply`): one of the models the
low-risk routing row routes, at the effort its `routes` edge names in
`using{effort}` (max where it names none), asked alone. While that model's plan
is full, the bug takes the default route instead of waiting for it. Its lander
asks for the small tier. `model_bakeoff` compares the runs.

Four gates precede the request; a gate refusing it still leaves the task filed:

- muted: `nofix` on the task's project or on the home project;
- at cap: `cap` of heal's own fixers running (one somebody made, whose `created`
  names an actor, holds none of heal's slots): native transcripts in `pending`,
  `running` or `queued`, or managed fixers with no `exit` and a process or a
  start under five minutes old. A native fixer holds its slot for `hold` (90
  minutes by default) from its last request: handing over a patch ends it, so
  one still going has handed over nothing. It carries on without the slot, and a
  notice asks it to submit what it has or say what stops it;
- same fault: a fixer holding a slot works on another open bug with the same
  fault, begun within ten minutes of this one in any tracker. The bugs keep
  tasks of their own, and the next fixer starts if that one ends with this bug
  still open. A bug a person waits on passes this gate and the cap;
- cooling down: a fixer for the bug started within `cooldown`.

Heal measures the rate over five UTC minute buckets, counting at most twenty
hits in each. One burst cannot raise priority or take the extra fixer slot. At
five capped hits per minute Heal raises the task priority to `0.5`; at ten it
raises it to `0`. A failed production build (@yaks/cloudflare/build-events) is
an incident from its first report. It never lowers a task's urgency. Incidents
go ahead of routine bugs, fastest first, and can use one extra fixer slot. A
person waiting on a bug still goes first. The extra slot does not bypass
subscription pace, `nofix`, cooldown, or task ownership. If nobody is working on
an incident and Heal cannot start a fixer, it knocks the operator once per
opening. With no operator session to tell, it leaves the knock at the home
project for the next operator, not its routine helper.

An app bug that identifies its platform mirror shares the task, fixer and
incident knock with that mirror. Heal uses the highest rate, not the sum of both
copies. The trackers keep separate bug records and marks; Heal leaves the shared
task open while either tracker reports the bug open. Old reports without a
mirror reference are not matched by title or fault text alone.

A native fixer remains active beyond five minutes without a process. A `settled`
fixer with an open bug waits for another tracker report or a newer
`deployed{live}` record from the yaks.app deploy catch-up. Heal sends the
continuation to the same session with the default model and configured effort. A
report is news only if it happened after the fixer started: an earlier one,
counted late, neither wakes nor replaces the fixer. A deploy continuation names
the live commit, its subject when known, and deployment time. The report count
and deployment time advance in the same guarded apply that appends the prompt
and reclaims a released task, so replays and restarts leave a quiet fixer
waiting. A deploy wake stays pending while the bug's task is `blocked` or has an
open `requires` prerequisite assigned to a person. New tracker reports can still
wake the fixer, except repeats of an outside service's outage (a fault starting
`outside:`) while the blocked task has a wake to come: one aimed at the task or
its fixer, or named in `blocked.on`. The tracker still counts those reports, and
the first pass after the wake tells the fixer of them. Another fault or another
service is a bug of its own, so it still gets a fixer. The follower's next
periodic pass can deliver the pending deploy wake once the prerequisite closes.
No new fixer starts on such a task while its prerequisite is open; the first
pass after it closes starts one. Another session takes a claim only from a
holder that has come to rest, as a spawn does
([@yaks/session `atRest`](../session/takeover.ts)): one at work, unknown, parked
on a dependency, waiting on a wake, or waiting on its own helper or spawned run
keeps it. No fixer starts on an unclaimed task, or is woken for it, while
another session started for it is still at work: a lander that closes the task
lets its claim go before it is done. The continuation observes the cap and
`nofix`, but not cooldown, which limits new fixer starts. Stopped, failed or
explicitly ended native sessions are not resumed, except a settled one that
ended because its task was completed: while the bug is open, the next report or
deployment reopens both. An open bug gets a replacement after cooldown only if
its report count grew since the last fixer, the tracker reopened it, or its task
was newly marked `low_risk`, which starts one new fixer and no more. A deploy
alone does not start a replacement. The same applies to a managed fixer that
exited or never started. An old fixer without a recorded report count takes the
current count as its baseline without starting a run.

Before ending a turn with the bug open, a fixer leaves its findings on the task.
A replacement starts with the previous fixer's comment or, if it left none, its
last reply, saved as a task comment. `bug_show` lists recorded outcomes and
landed commits under `attempts`, one per fixer session. Recording an outcome
never resolves the bug.

A fixer handles other open bugs with the same confirmed cause in the same
session. If the evidence runs out on a possible product failure, the fixer marks
its task blocked with the missing evidence and ends its turn. From its sandbox
it does that with `submit_patch`'s `missing`, and names a commit that already
fixed the bug with `fixed`; neither starts a model where the host can check a
patch. The bug remains open for new reports. If the report needs no product
change, the fixer archives it with the reason instead of marking it fixed.

The follower retries held tasks each pass while the tracker bug is open, even
when the local task was completed without a newer regression. The continuation
or fresh request and removal of `completed` land atomically; if a gate refuses,
completion stays until a later pass can continue. For example, a settled native
fixer that completed its task can reopen it when the next report or deployment
arrives. A deployment already live when the task was completed wakes nobody, and
Heal asks the tracker for the bug again just before it wakes or replaces a fixer
on an open bug, so one resolved or archived since the pass read it wakes nobody
either. A newer tracker regression still requests a fresh fixer rather than
resuming the previous opening's session. A cancelled task stays cancelled until
its bug hits again (`bug.last` after the cancellation): an open bug nobody works
never closes, so the hit reopens the task the way a regression reopens completed
work, with a knock and a fixer under the usual gates. Dismissing a bug is an act
on the bug: archive it with its reason.

A task's state never marks its bug: cancelling, reopening or completing a task
leaves the bug as it was. A completed task resolves nothing: a resolution needs
its explanation, which only the resolver can give, so its bug stays open until
someone resolves it explained. Archiving a bug is likewise an act on the bug,
with its reason (`bug_archive`). A tracker resolution completes its task;
archival cancels it, carrying its reason. A letter's task filed after the bug
was closed stays open: whoever holds it reads whether the bug is back, and
reopens it (`bug_reopen`) if so. The mark keeps the tracker's time
(`completed{resolved}`, `cancelled{archived}`) beside its own `at`, so a bug
that comes back before its task is closed still reopens it. That time says the
tracker tells of the act, so the mark starts no one
([@yaks/session](../session/README.md)): the bug's letters and its fixer's
report tell of it, and a resolution is not a failure. Only open bugs file tasks
or request fixers. A running fixer that holds a bug's task marks the bug
`taken{task}` in its tracker, as soon as heal starts it and again on a replay
that finds no mark for the bug's current opening, so the bug's letter thread
hears a fixer started. Terminal native sessions do not mark bugs taken.
[Tracker](../tracker/README.md) owns these marks: resolution allows a later
regression to reopen the bug; archival stops its notifications. A regression
newer than completion reopens its task immediately, even while fixer starts are
paused. Each new bug and each reopening writes one `knock{target}` for the home
project, or tells the session its work raised as above, in the write that files
or reopens the task. The task is its receipt, so a replay, a restart, a second
tracker holding the same bug or a moved stamp sends no second knock; a
regression after the next completion sends a new one. A reopening's knock names
the hit that reopened it, from `regressed{message,
commit}`. Its last line says
what heal did about the bug: that a fixer starts on it, or which gate holds one
back (fixers off, at cap, cooling down), so whoever hears the knock knows
whether the work waits for them.

The follower writes each mark through the same client's `/apply` door, with
`optimistic: false` to await tracker admission. Its task and `about` edge are
the durable receipt: every pass, including the first after a restart, retries a
missing mark without a retry limit or a separate checkpoint. An existing mark
writes nothing. Preconditions on the marks and regression reject a stale answer
if the tracker changes before admission. Each configured tracker receives only
marks for bugs it answered, in its answer or by id. No tracker database is
opened.

The subscription reconnects with [sync](../sync/README.md)'s backoff and asks
for a fresh answer; while disconnected, its cached answer is not ready and files
nothing. An opening or query refusal is reported and retried. A failed yak.sh
apply rolls back and is reported; the next pass retries the bug from the current
tracker answer, without advancing a checkpoint. A failure reports at once,
tagged with the step that caught it (`open`, `owed read`, `read by id`, `mark`,
`reconcile`); the same failure at that step again, a blip the next passes ride
out or one 503 across every bug's mark, is not reported again, and the step's
next success logs how long it failed. A platform tracker that could not answer
for now (`Unavailable`, a 503 or a timeout) is a log line instead, as it is to
the tracker's own poll: only one that has not answered that step for five
minutes (`OUTAGE`, @yaks/tracker) is reported, once. Shutdown closes
subscriptions and stops the pause between passes.

## Config

Task filing needs yak.sh's task, project, doc and edge vocabulary; fixer
requests also need its session, model and process vocabulary. The follower keeps
tracker vocabulary in its separate RAM client, so the yak.sh graph needs no
`bug` component. Heal declares `fixer` and `nofix` and contributes its follower
service.

```json
{
  "use": "@yaks/heal",
  "with": {
    "trackers": ["http://127.0.0.1:5175"],
    "remote": {
      "url": "https://your-tracker-worker.example",
      "secret": { "secret": "TRACKER_SECRET" }
    },
    "effort": "high",
    "project": "P-1",
    "cap": 2,
    "cooldown": 1800000,
    "cli": "yak --config /home/me/.yak/tracker.json"
  }
}
```

`trackers` names base URLs of tracker graphs, not database files or config
paths. `remote` is the platform tracker Worker, the same `{url, secret}` as
@yaks/tracker's own `remote`, read as it says its bugs moved and every 30
seconds at most. With neither, the follower has nothing to do. `project` is an
id or a name. `effort` is what each fixer asks of the native default. `cap`
defaults to 2; `cooldown` defaults to 1800000 ms; a changed tracker answer
starts a pass within a second, and `every` (default 60000 ms) re-checks the
gates and task marks when nothing changed. `cli` is the command line a fixer
runs the tracker's tools with (default `yak`): on a box whose tracker keeps a
config of its own, `yak --config` naming it. Every key is optional. With `nofix`
on the home project, bugs still get tasks, but no fixer is requested. A host
running without duties runs no follower.

## Exports

The root export is `healDoc` and the pure `actionable` filter.
`@yaks/heal/vocab` exports `healDoc` and `docs` for plugin loaders.
`@yaks/heal/routes` and `@yaks/heal/views` are the fixer switch.
`@yaks/heal/service` exports `service`, `track` (a headless tracker watch),
`follow` (one tracker's pass), and `taskEid`. `service` accepts `open(url)`
returning a `Tracker` (a client `Watch` of the open bugs, with `mutate` and
`get`, which reads bugs by id whatever their marks) and an abortable
`wait(ms, signal)` for hosts with their own graph transport or clock.

`await follow(graph, options)(bugs, url, tracker.mutate)` reads the pass's work
for `bugs` and answers `(bug) => Promise<void>`, which reconciles one of them
through the same acknowledged write door; its `turn(bug)` is when the bug last
had a fixer's turn since it opened, `''` for never. `taskEid(bug)` is the eid of
a bug's task.

This pass runs with fixers off on the home project, so it files the task and
requests nobody:

```ts
import { follow, taskEid } from '@yaks/heal/service'
import { healDoc } from '@yaks/heal/vocab'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { graph, mint } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { notifyDoc } from '@yaks/notify/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { processDoc } from '@yaks/process'
import { projectDoc } from '@yaks/project'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { sessionDoc } from '@yaks/session'
import { taskDoc } from '@yaks/task'
import { equal } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  edgeDoc,
  docDoc,
  taskDoc,
  projectDoc,
  personaDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  processDoc,
  notifyDoc,
  healDoc,
], [kernelKeywords, edgeKeywords])
let g = graph({ vocab, storage: ram(vocab) })
let project = mint()
await g.apply([{ entity: { eid: project }, project: {}, nofix: {} }])

let bug = {
  entity: { eid: mint() },
  bug: { fault: 'missing row', hits: 1, last: '2026-01-01T00:00:00.000Z' },
  doc: { title: 'TypeError: missing row' },
}
let pass = follow(g, { project })
let settle = await pass([bug], 'http://tracker.test', async () => {})
await settle(bug)

let [task] = await g.get([taskEid(bug.entity.eid)])
equal(task.task, { status: 'open' })
equal((task.filed as { project: string }).project, project)
equal(await g.read('.fixer'), [])
```

`@yaks/fts` has a `heal()` that rebuilds a full-text index. That is a different
act.
