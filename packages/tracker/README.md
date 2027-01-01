# @yaks/tracker

Error tracking as graph data: it captures what a program catches, keeps each
failure through an outage, groups the failures with one cause into a bug, and
holds a bug open until someone explains its fix.

## Terms

An **occurrence** is an entity with `error{}`: one sample of a mistake, standing
for `error.hits` hits (one when omitted). A **fault** is the key that says which
occurrences are the same mistake: the broken entity's kind, the message without
its volatile parts and the top frame of the stack. A **bug** groups the
occurrences with one fault. A failure Cloudflare names by its `reference` is the
platform's, so its fault has no frame: one storage reset caught by several calls
is one bug.

A **sink** is where a reporter sends an occurrence. A **spool** is the sink that
writes it to a durable file first, and a **record** is one reporter's batch of
bundles kept there. **Intake** admits records into the tracker's graph.
**Grouping** then joins each occurrence to its bug and adds its hits to
`bug.hits`. A bug **regresses** when an occurrence reopens it after it was
resolved.

[Entity, eid, bundle, plugin, hook and actor](../graph/README.md#data-model) are
[@yaks/graph](../graph)'s terms, a [mark](../vocab/README.md#vocabulary) is
[@yaks/vocab](../vocab)'s, and [effect](../effects/README.md) is
[@yaks/effects](../effects)'s.

## Hosted app failures and tool refusals

`@yaks/tracker/app-report` submits an app occurrence to a supplied sink and,
when the failure could be the platform's, submits a separate platform copy.
`@yaks/tracker/app-errors` reads and marks occurrences through caller-admitted
stores. `@yaks/tracker/unseen` formats the resulting occurrences and interprets
archive selections without accessing a store.

A host binds the rest to its own directory, stores and sessions, since this
package sits below the ones that know a space or an app:

- `space-tracker`: `spaceTracker(lent)` reads and marks the occurrences in a
  space's tracker under a short-lived ticket, lists what one person met lately,
  and says what a page is told of its own reports. The host lends its request
  tally and its failure reporter.
- `refused-watch`: `refusedWatch(host)` files a page's watch its store refused
  as the app's break, once
- `app-breaks`: `appBreaks(host)` files an app's break, reads what is open
  across a space, serves each occurrence once and archives it. The host lends
  its directory, its stores, the headers a caller is vouched by and who is
  looking.
- `app-recovery`: sends each distinct failure of a release to the space that
  owns it (`repair`), and says whether a person's problem is being fixed.
- `app-errors-tool`: the `app_errors` answer over the host's way to an app.
- `report-audience`: which page reports are automated, counted apart and never
  filed. The host lends how it classes a sender, how it knows an app's own
  worker, and the source its own checks tag a visit with.
- `early-report`: `reportTag`, and `EARLY_REPORT`, the script that holds what a
  page raises before the reporter loads.
- `interaction-report`: `reportInteractions`, the door a page's interaction
  timings arrive at. The host lends the names of its pages and controls, so no
  other text is kept.
- `interaction-browser`: `watch(names)`, the page's half: it times each
  interaction and reload and posts it to that door, under the names the page's
  own script lends.
- `refused`: what an app's routes answer when they refuse: `SAYS`, the sentence
  each code says to a stranger, `MEMBER` to someone signed in, `WAITING` to
  someone whose invitation waits, and `json`, a refusal as a route answers it.
- `refusals-vocab`: the hourly refusal report a directory owes.

`@yaks/tracker/refusals` records tool refusals separately from bugs. It removes
argument values from messages, groups occurrences, and atomically writes a
host-supplied report letter with the marks that prevent double counting.

## From a report to a resolved bug

This example reports a failure into a spool held in memory, admits it, groups
it, resolves the bug and lets a later occurrence regress it:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { apiDoc } from '@yaks/api/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { group, trackerDoc } from '@yaks/tracker'
import { plugins } from '@yaks/tracker/graph'
import { intake } from '@yaks/tracker/intake'
import { report, spool } from '@yaks/tracker/report'
import { computed } from '@yaks/tracker/vocab'
import { equal, throws } from '@yaks/testing'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  toolsDoc,
  apiDoc,
  docDoc,
  mailDoc,
  trackerDoc,
], [kernelKeywords])
let g = graph({ vocab, storage: ram(vocab, { computed }), plugins: plugins() })

let app = crypto.randomUUID()
let lines: string[] = []
let sink = spool((line) => void lines.push(line))
let fail = async (message: string, at?: string) => {
  lines.length = 0
  await report(new TypeError(message), {
    sink,
    at,
    during: { app, kind: 'call' },
  })
  let [occurrence] = JSON.parse(lines[0])
  await intake(g, async function* () {
    yield { rows: JSON.parse(lines[0]), ack: () => {} }
  })
  return await group(g, occurrence.entity.eid)
}
let bugs = (status: string) => g.read(`.bug.status=${status} *`)

let bug = await fail('missing row 42')
equal(await fail('missing row 99'), bug) // the same fault
equal((await bugs('open')).map((b) => (b.bug as { hits: number }).hits), [2])

let resolve = (resolved: Record<string, string>) =>
  g.apply([{ entity: { eid: bug! }, resolved }])
await throws(() => resolve({}), 'explanation')
await resolve({ cause: 'a row was read before its write', recur: 'no' })
equal((await bugs('resolved')).length, 1)

await fail('missing row 7', '2099-01-01T00:00:00.000Z')
equal((await bugs('open')).length, 1)
```

## Exports

| Export         | Owns                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| `.`            | Fault keys, grouping patches, regression and retention                                                       |
| `./backup`     | A nightly backup's receipt and the client that posts it                                                      |
| `./vocab`      | Tracker words, RAM computations and SQL-derived expressions; `admin_errors`, only for a config that names it |
| `./report`     | Capture, transport, `coalesce` and a page's reports                                                          |
| `./instrument` | A class whose construction and every method run inside a given reporting boundary                            |
| `./page`       | Classic browser capture script and the page's trail of thirty breadcrumbs                                    |
| `./effects`    | `error_group`, `error_frames`, `bug_settle`, `app_repair`, `bug_digest`                                      |
| `./views`      | Bug pages, list rows, error frames and the Bugs destination                                                  |
| `./tools`      | The bug, turn and errors tools, over this graph, the yak.sh tracker, a remote, or the `tracker` a host lends |
| `./timings`    | An Operator turn's timings, or the newest turns', read from the platform tracker                             |
| `./bundled`    | A bundle's frames mapped to their sources through the maps its Worker version shipped with                   |
| `./service`    | Spool record admission and acknowledgement                                                                   |
| `./remote`     | Signed remote reads, bug marks and durable error delivery                                                    |
| `./poll`       | A polled watch of the platform tracker's bugs, or a space tracker's, with marks                              |
| `./fixtime`    | Time to fix: first seen (or regressed) to resolved                                                           |
| `./digest`     | The daily digest of bugs: its letter, its wake and its sending                                               |
| `./chart`      | The digest's chart as a PNG, drawn from its address's query string                                           |
| `./errors`     | The admin_errors report: unresolved bugs, newest first, and their time to fix                                |
| `./met`        | What one person met: the occurrences that reached them, with the trail before each                           |
| `./everywhere` | One read of every tracker on yaks.app: the platform's and each space's it lists                              |
| `./graph`      | The precondition refusing an unexplained resolution                                                          |
| `./outside`    | What a reporter sends of an outside service's health (`health`)                                              |
| `./intake`     | `ingest`, `intake` and the bounded trace admission                                                           |
| `./transport`  | Which failed fetches got no answer                                                                           |
| `./script`     | The source of `./page`, for a server to weave into a page                                                    |
| `./file`       | A spool in a directory                                                                                       |
| `./routes`     | Read-through access to the tracker Worker                                                                    |
| `./ticket`     | The signed ticket that access carries                                                                        |
| `./merge`      | Consolidating groups that hold one fault                                                                     |
| `./brief`      | How a long message, file or commit reads in one line                                                         |
| `./resolution` | A resolution's explanation: its check and how it reads                                                       |

## Resolving a bug

A bug is resolved only by an agent that fixed its cause and saw the fix live,
and every resolved bug says how. The resolver writes the explanation on its
mark, `resolved{at, by, via, broke, cause, since, fix, live, recur}`: what broke
and whom it reached, in plain words (`broke`); why (`cause`); the commits that
introduced it (`since`) and fixed it (`fix`), each by its full sha (the tool
reads a short one as Git does); and whether it can come back, and why (`recur`).
A fix that is not a commit, such as a key put in the vault, is said in `cause`.
When the fix's deploy time is known, pass it as `--live <timestamp>` so the
tracker can distinguish samples that include time before the fix. The `./graph`
facet refuses a bug's resolution without `cause` and `recur`, or with a commit
named by anything but a full sha, at every door. The tool asks for `broke` too,
and refuses one commit named as both `since` and `fix`.

`explanation` keeps what a call says of these, and `unexplained` names what a
resolution lacks:

```ts
import { explanation, unexplained } from '@yaks/tracker/resolution'
import { equal } from '@yaks/testing'

equal(explanation({ bug: 'b', cause: 'a race' }), { cause: 'a race' })
equal(unexplained({ cause: 'a race', recur: 'no: the lock holds' }), [])
equal(unexplained({ cause: ' ', fix: 'abc1234' }), ['cause', 'recur', 'fix'])
```

```sh
yak bug resolve <bug> --broke '…' --cause '…' --since <sha> --fix <sha> --recur '…'
```

Resolving a resolved bug again replaces its whole explanation, clearing what the
new one leaves out, so a wrong commit is corrected without reopening the bug,
which would wake its fixer.

If the fix only changes how the platform groups reports, pass `--settle=false`
to resolve the platform group without closing the linked app reports or
rerunning affected work. Leave the flag out when the fix also addresses those
reports.

The `./tools` facet's runs are `bug_list`, `bug_resolve` and the rest as
functions of a call and a graph. A resolution of a yak.sh bug comes back as a
patch for the runner to apply. `settle` from `./effects` then archives the bug's
own reports of a person's app, which a space's tracker holds, and closes what
its occurrences stand for elsewhere: an occurrence tagged with a space's `scope`
and its `occurrence` there is archived in that space's tracker, and each space
whose stopped work one names in a `rerun` tag is handed the faults to run again.

A bug resolved before `settle` archived a tracker's own reports left them open.
Each space's hosted tracker closes those once, on its alarm, with `settleOwn`.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { apiDoc } from '@yaks/api/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { trackerDoc } from '@yaks/tracker'
import { computed } from '@yaks/tracker/vocab'
import { settle } from '@yaks/tracker/effects'
import { runs } from '@yaks/tracker/tools'
import { valueIn } from '@yaks/tools/value'
import { equal } from '@yaks/testing'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  toolsDoc,
  apiDoc,
  docDoc,
  mailDoc,
  trackerDoc,
], [kernelKeywords])
let g = graph({ vocab, storage: ram(vocab, { computed }) })
let bug = crypto.randomUUID()
await g.apply([
  { entity: { eid: bug }, bug: { fault: 'f', hits: 1 } },
  {
    entity: { eid: crypto.randomUUID() },
    error: {
      bug,
      at: '2026-01-01T10:00:00Z',
      fault: 'f',
      tags: { scope: 'space', occurrence: 'theirs', rerun: 'space' },
    },
  },
], { trusted: true })

let tools = runs()
let call = (args: Record<string, string>) => ({
  entity: { eid: crypto.randomUUID() },
  call: { args },
})
let listed = valueIn(await tools.bug_list(call({}), g))
equal((listed?.rows as unknown[]).length, 1)

let said = { broke: 'saves failed', cause: 'a race', recur: 'no' }
await g.apply(await tools.bug_resolve(call({ bug, ...said }), g))
equal((await g.read('.bug.status=resolved')).length, 1)

let archived: unknown[] = [], again: unknown[] = []
await settle(g, bug, {
  settle: async (scope, eids) => void archived.push([scope, eids]),
  rerun: async (owner, faults) => void again.push([owner, faults]),
})
equal(archived, [['space', ['theirs']]])
equal(again, [['space', ['f']]])
```

Nothing resolves a bug on its own. A bug that stopped, went quiet or passed on a
rerun is not resolved: it stays open until an agent finds its cause, fixes it
and sees the fix live. A fixer resolves its bug as its last step
([heal](../heal/README.md)). A bug resolved without its cause fixed is reopened,
which takes the resolution back and leaves the bug open, with its occurrences
and thread as they were; a bug whose opening was told is not told again. The
session that holds or finished the bug's task owns the bug, so an agent that
disagrees with its resolution comments on the task rather than reopening it:

```sh
yak bug reopen <bug>
```

The bug's page, `yak bug show` and `yak admin errors` read the same explanation
(`explained` in `./resolution`). A resolved bug with no explanation says so.

## Reporting

Load `trackerDoc` with @yaks/kernel, @yaks/provenance, @yaks/tools, @yaks/api,
@yaks/doc and @yaks/mail. RAM takes `computed`; SQL storage takes `derived`.
`bug.status` comes from the resolved/archived marks. `bug.people` counts the
distinct people its retained occurrences reached, by their `user_id` tag, and
`bug.account` is `person` when any reached a person or a person's space and
`test` when only test accounts: a customer's bug reads apart from a probe's. Who
wrote an occurrence is the reporting process, never whom it reached. `bug.hits`
is historical and does not shrink when occurrences are trimmed.

`report(error, context)` never throws. Context supplies `sink`, the failing
work's `actor`, commit/version, global `during` references, and optionally a
request bundle. `caught` excludes refusals. Request bodies, headers and query
strings and console argument arrays are not sent. A failed sink uses the
fallback, or console, without reporting itself recursively.

[@yaks/tools](../tools/README.md) declares `exception{type, value}` for what was
thrown in an answer or transcript entry. Tracker extends it with `stack`,
`frames` and `mechanism` on an error occurrence. Catch boundaries report the
original failure separately; recording a failed call's history never creates
another occurrence.

`coalesce(sink)` is a sink wrapper with a 60-second window per app and fault,
using the same `faultKey` and explicit `error.fault` as grouping. A fault's
warnings and errors have separate windows, since only an error opens a bug, so a
warning never holds back the error after it. The first sample reaches the sink
immediately with its stack and context. Repeats keep only the latest sample and
accumulate hits; the timer sends that sample once with the repeat count and
forgets the window. The next occurrence goes at once. One minute bounds a
continuous flood to two deliveries per window per minute while keeping
first-failure notification immediate. Options accept a `window` in milliseconds
and a `clock` with `now()` and `after(ms, run)` returning a cancel function.
`flush()` ends current windows; `close()` also cancels timers and waits for
deliveries. A forced process exit can lose unflushed repeats.

```ts
import { equal } from '@yaks/testing'
import { coalesce, report, spool } from '@yaks/tracker/report'

let records: string[] = []
let sink = coalesce(spool((line) => {
  records.push(line)
}))
await report('missing row 42', { sink })
await report('missing row 99', { sink })
await report('missing row 100', { sink })
await sink.close()
equal(records.map((line) => JSON.parse(line)[0].error.hits ?? 1), [1, 2])
```

The queue sink takes a binding with `send`; the spool sink takes an append
function; the post sink takes a URL and an optional fetch implementation. The
yak.sh service takes a `source()` yielding `{rows, ack}` records. It calls `ack`
only after graph admission. The `/file` adapter appends one fsynced JSONL
segment per record and removes it only on acknowledgement. An incomplete tail
stays on disk while complete records continue. Segments use independent names,
so concurrent processes never share an append offset.

`report` sends any failure it is given. `caught` is the same, except that it
sends nothing for a refusal:

```ts
import { equal } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import { caught, post, queue, report } from '@yaks/tracker/report'

let queued: unknown[] = []
let sink = queue({ send: async (rows) => void queued.push(rows) })
await caught(new CallError('title', 'title is required'), { sink })
await caught(new TypeError('missing row 42'), { sink })
equal(queued.length, 1)

let posted: string[] = []
let server = (async (url: string) => {
  posted.push(url)
  return new Response(null, { status: 204 })
}) as typeof fetch
await report('missing row 42', {
  sink: post('https://box.test/intake', server),
})
equal(posted, ['https://box.test/intake'])
```

`@yaks/tracker/instrument` puts a class inside a reporting boundary:
`instrument(Class, enter)` runs its construction and every method through
`enter`.

```ts
import { instrument } from '@yaks/tracker/instrument'
import { equal } from '@yaks/testing'

class Shelf {
  find(title: string) {
    return title
  }
}
let entered: string[] = []
let Watched = instrument(Shelf, (_args, name, run) => {
  entered.push(name)
  return run()
})
new Watched().find('Emma')
equal(entered, ['Shelf constructor', 'Shelf find'])
```

`@yaks/tracker/file` is a spool in a directory: `files(dir)` gives the `append`
for a spool sink and the `source` intake reads. `standingIn(dir)` keeps beside
it the tag the service's reconciliation reached, so a restart reads only the
bugs that moved since. A start a day after the last full read reads every bug
again.

```ts
import { files } from '@yaks/tracker/file'
import { report, spool } from '@yaks/tracker/report'
import { equal } from '@yaks/testing'

let { append, source } = files(await Deno.makeTempDir())
await report('missing row 42', { sink: spool(append) })
let read = async () => {
  let records = 0
  for await (let record of source()) {
    records++
    await record.ack()
  }
  return records
}
equal(await read(), 1)
equal(await read(), 0) // an acknowledged record is not offered again
```

Capture keeps no request query, headers, body or console arguments, and no
credential an address carries: a page token or link code in a `~` segment, a
ticket after `_preview/`, a URL's user and password, or a query parameter named
for a secret (`./report` `redacted`). It withholds them from every component of
every row it captures, so no bug title, occurrence, letter or digest quotes one.

`redacted(text)` and `withheld(row)` are that rule on their own:

```ts
import { redacted } from '@yaks/tracker/report'
import { equal } from '@yaks/testing'

equal(redacted('https://a.test/x/~s.t/y'), 'https://a.test/x/~token/y')
```

`effects({graph}, options)` accepts an `enrich` function for frame resolution,
and the digest's mail `to`, `from`, tracker web `url`, global tracker `store`
eid and `chart` address. Local CLI composition turns the configured
`code: {cwd, url, origins}` into frame enrichment through the fleet catalog and
a commit resolver for the bug tools.

No effect writes a letter about one bug. Agents hear of each new bug at once
from the open-bug watch (@yaks/heal), which files its task and knocks; a person
reads the daily digest (below), which the platform tracker sends to its `to`.

## Grouping

`faultKey` makes a fault from a kind, a message and a stack, and `normalize`
removes a message's volatile parts:

```ts
import { faultKey, normalize } from '@yaks/tracker'
import { equal } from '@yaks/testing'

equal(
  normalize('T-42 failed at /srv/app.ts:10:3 after 300 tries'),
  '# failed at # after # tries',
)
equal(faultKey('call', 'missing row 42'), faultKey('call', 'missing row 99'))
```

`group(graph, eid, enrich?)` groups one occurrence and returns its bug's eid,
`grouped` builds those writes from rows you hold, and `trim` applies retention.
An occurrence keeps a reporter's UUID, so a record sent again is the same
sample. Grouping links it and adds its hits in one write. Its references may
name entities in other stores.

Retention keeps, in the active graph, the newest hundred occurrences, the first
of each commit (or version without a commit) and the newest of each owner named
in a `rerun` tag. Every admitted occurrence is stored with its stack and tags
before retention moves older ones into graph trash. Its identity remains, so
redelivery never recounts an occurrence in trash. Bugs, letters and their
lifecycle remain readable. Grouping reads its bug's counters, and an earlier
occurrence only after a resolution, to ask whether one shares its release;
trimming reads each occurrence's time and release, and none while the bug's hits
are within the newest it keeps. Reframing writes a bug's culprit or spot only
where it moved.

An occurrence regresses a resolved bug when its `error.at` is later than
`resolved.at`, unless its commit (or version without a commit) was seen in the
group by then: that is old code still running. One naming no release, such as a
systemd unit's failure reported from outside the unit, regresses on its time
alone. Earlier occurrences and occurrences at the resolution timestamp still
count, but retain `resolved` and `notified` without adding `regressed`.

A report measured over an interval carries `error{at, window_start, …}`. The
interval can reopen its bug if it starts at or after the fix went live
(`resolved.live`, with `resolved.at` as the fallback). The reporting process's
commit is kept on the occurrence for diagnosis. A sample spanning the deploy
still counts and keeps the resolution in place.

An occurrence whose `error.level` is `warning` joins no bug, unless it is of an
outside service's outage that lasted (below). Examples include a press or open
slower than its budget but within twice it, a Slow turn, a storage Scan, and a
SlowRead. The digest counts warnings on the day they occur. Grouping deletes
warnings older than the chart's fourteen days.

A failure with status 503 (`unheard`) is a warning unless its catch names a
level. Code that retries one and still fails, where the cause can only be ours,
reports it with `level: 'error'` before throwing it, so it opens a bug while its
caller may still ask again. The compiler's catalog check does
(`packages/esbuild/host/app-compiler.ts`, `serving`).

A caught `Unsent`, `ServFail` (a customer's own DNS) or `Busy` (a call still
running) is only ever a warning. A service that stays silent opens its bug
through the call that asked it (below), and an effect that gives up on one is
reported as an error.

### Outside services

A call made through [@yaks/outside](../outside/README.md) tells an observer each
attempt that failed and each call that was answered. `health()` (`./outside`)
turns those into rows for a sink, one instance for each process. A transient
failure is a warning with `unanswered{outside}`. A Worker folds repeats within
ten seconds into one row's `error.hits`, and the digest counts every hit. An
answer is a row with these properties:

```
outside{service, operation, scope, report_after, answered}
```

It is sent at most once in a tenth of `report_after`, or sooner after a failure,
so a call to a healthy service usually costs a map lookup.

Intake keeps the latest `answered`, whatever order the rows arrive in. An outage
is the failures since then, so nothing held in a process decides it and a
restart loses nothing. A failure opens the bug when it finds the outage has
lasted `report_after`; later failures join the bug until the service answers.
Since a kept answer can be two beats old, an outage that follows one counts from
no sooner than two tenths of `report_after` after it. An answer ends the outage
and leaves its bug open. A service nobody calls opens nothing.

A Worker passes `observed` (`@yaks/workerd/defects`) as the call's `observe`,
and a yak.sh plugin passes `host.observed`.

A failure's row carries what the service said of itself in its tags: `status`,
the HTTP status, and `upstream_request`, the service's own id for the request,
which is what to quote when asking it why. Nothing of the request is kept.

`retained(rows, count)` is that choice on its own, and `trim(graph, bug, count)`
applies it:

```ts
import { retained } from '@yaks/tracker'
import { equal } from '@yaks/testing'

let at = (eid: string, day: number) => ({
  entity: { eid },
  error: { at: `2026-01-0${day}`, commit: 'c1' },
})
// the newest one, and the first of the commit
equal([...retained([at('a', 1), at('b', 2), at('c', 3)], 1)].sort(), ['a', 'c'])
```

### Probes

A **probe** is an occurrence sent to prove the path from a reporter to grouping,
as the tracker Worker's deploy canary is: an `error` beside `probe{grouped}`. It
is delivered, admitted and handed to `error_group` like any occurrence, and
grouping reads what it reads for one, then writes only the probe's receipt,
`probe.grouped`: no bug, so nothing notifies and nothing reaches a fixer. Its
sender reads the receipt. Each probe's grouping deletes the probes grouped over
an hour before, so they do not accumulate.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { apiDoc } from '@yaks/api/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { group, trackerDoc } from '@yaks/tracker'
import { computed } from '@yaks/tracker/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  toolsDoc,
  apiDoc,
  docDoc,
  mailDoc,
  trackerDoc,
], [kernelKeywords])
let g = graph({ vocab, storage: ram(vocab, { computed }) })
let at = new Date().toISOString()
let warning = crypto.randomUUID(), probe = crypto.randomUUID()
await g.apply([
  {
    entity: { eid: warning },
    error: { at, level: 'warning', message: 'Slow turn' },
  },
  { entity: { eid: probe }, error: { at, message: 'canary' }, probe: {} },
], { trusted: true })
equal(await group(g, warning), undefined)
equal(await group(g, probe), undefined)
equal((await g.read('.bug')).length, 0)
equal((await g.read('.probe.grouped')).length, 1) // the probe's receipt
```

A bug wears `during{session, entity, kind}` from the occurrence that opened it,
first or reopening, when that occurrence names a session: the session whose work
raised it, the work it was doing and its kind, so the bug goes to them
(@yaks/heal). A `ci` kind says CI on main blamed the commit that session landed
(`bench/ci.ts`); a `made` kind says the report is about something that session
made on yaks.app; any other names a session that only saw the failure. An
opening that names none clears it.

Bundle content hashes are omitted from fault keys and the bug's fallback spot,
including nested esbuild bundle names. Captured stacks keep their original
bytes. `./merge` consolidates older hash-split groups, preserving historical
counts and occurrences. Duplicate identities carry `merged{into}`; bug reads and
marks follow them to the survivor, so issued links keep working.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { apiDoc } from '@yaks/api/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { trackerDoc } from '@yaks/tracker'
import { computed } from '@yaks/tracker/vocab'
import { regroup, survivor } from '@yaks/tracker/merge'
import { equal } from '@yaks/testing'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  toolsDoc,
  apiDoc,
  docDoc,
  mailDoc,
  trackerDoc,
], [kernelKeywords])
let g = graph({ vocab, storage: ram(vocab, { computed }) })
let [first, second] = [crypto.randomUUID(), crypto.randomUUID()]
let bug = (eid: string, hash: string, day: string) => ({
  entity: { eid },
  bug: { fault: `at app-${hash}.js:1`, hits: 2, first: day, last: day },
})
await g.apply([
  bug(first, 'a1b2c3d4', '2026-01-01'),
  bug(second, 'e5f6a7b8', '2026-01-02'),
], { trusted: true })
equal(await regroup(g), { bugs: 1, merged: 1 })
let kept = await survivor(g, second)
equal(kept?.entity.eid, first)
equal((kept?.bug as { hits: number }).hits, 4)
```

Groups made solely from imported historical occurrences inherit a lifecycle mark
only when every occurrence carries it, keeping the latest historical stamp.
Importing an unmarked occurrence clears an inherited mark. Existing reporter
groups and later actions on a group retain their own lifecycle; historical
imports count without causing a release regression.

## The daily digest

The digest is one letter a morning about bugs, not one per bug. Its wake
(`wake()` in `./digest`, `digest{}` beside a recurring `wake` at 07:00
America/Detroit) fires `bug_digest`, which writes that day's letter to `to` from
the bug rows: the bugs that opened (first seen or regressed) and were fixed in
the day before, each fix's time to fix and their median, every open bug with how
long it has been open and the task a fixer took it for (`taken.task`, "nobody"
without one), and whom each reached, a person's in bold. Each table lists
fifteen, those that reached a person first, then the most hit (the slowest fix
among fixes), and counts the rest; a headline is cut to one short line. A day
owns one letter (its eid derives from the store, recipient and day), so a
retried firing writes nothing more. Each new scheduled digest withdraws older
pending scheduled deliveries. When the sender returns, only the newest scheduled
digest can still go out.

On yaks.app the Worker's tracker sends it
([workers/tracker](../../workers/tracker/README.md)), so its wake and its
letters are rows in that store, read through its `/query`. A yak.sh graph holds
neither.

`digest(bugs, now, places)` writes the letter's title and Markdown body, and
`send(graph, now, {to})` reads the bugs and writes the day's letter once. In the
platform tracker's store the letter also has a section on yaks.app's interaction
timings over the last day, and a host's `more` sections go at the top of the
body.

```ts
import { equal, ok } from '@yaks/testing'
import { digest } from '@yaks/tracker/digest'

let { title, body } = digest(
  [{
    entity: { eid: 'a' },
    doc: { title: 'TypeError: x' },
    bug: { first: '2026-11-20T09:00:00Z', hits: 2 },
  }],
  Date.parse('2026-11-20T12:00:00Z'),
  { bug: (eid) => `https://bugs.test/${eid}` },
)
equal(title, 'Bugs, Nov 20: 1 new, 0 fixed, 1 open')
ok(body.includes('[TypeError: x](https://bugs.test/a)'))
```

Above the tables is a chart of the last fourteen days: bugs opened (blue) and
fixed (green) each day, the warnings caught that day (grey), and the median time
to fix of the day's fixes (the amber line). The day the letter goes out is
outlined, since it is not over. It is one of [@yaks/chart](../chart)'s: a PNG,
since a mail client draws no SVG and fetches what it shows. The letter's image
points at the `chart` option's `/chart.png` with the chart in its query string
(`query()` in `./chart`), and `serve()` draws it from that alone, so the door
that serves it reads nothing and needs no ticket. The same door draws any
@yaks/chart address, and the address of a letter sent before charts were shared.

```ts
import { equal } from '@yaks/testing'
import { plot, query, serve } from '@yaks/tracker/chart'

let week = [{ day: '2026-11-19', opened: 3, fixed: 1, warned: 5, fix: 240_000 }]
equal(plot(week).line?.head, '4m')
let image = await serve(new URL(`https://bugs.test/chart.png?${query(week)}`))
equal(image.headers.get('content-type'), 'image/png')
```

`@yaks/tracker/fixtime` measures the time to fix a bug, from when it was first
seen or last regressed to when it was resolved:

```ts
import { fixtime, span } from '@yaks/tracker/fixtime'
import { equal } from '@yaks/testing'

let fixed = {
  entity: { eid: 'b1' },
  bug: { first: '2026-01-01T10:00:00Z' },
  resolved: { at: '2026-01-01T12:30:00Z' },
}
equal(span(fixtime(fixed)!), '2h30m')
```

`errors` from `@yaks/tracker/errors` reports the unresolved bugs of every
tracker it is handed, newest first, with how long the resolved ones took to fix
and which outside services failed in the window, whether or not that opened a
bug.

```ts
import { ok } from '@yaks/testing'
import { errors } from '@yaks/tracker/errors'

// A stand-in for the tracker Worker, holding one open bug.
let worker = (async (url: URL) => {
  if (url.pathname == '/scopes') return Response.json({ scopes: [] })
  if (url.pathname == '/query') return Response.json([])
  if (!url.searchParams.get('query')!.startsWith('!resolved')) {
    return Response.json([])
  }
  return Response.json([{
    entity: { eid: 'b1' },
    doc: { title: 'TypeError: x' },
    bug: { first: '2026-11-20T09:00:00Z', hits: 3 },
  }])
}) as typeof fetch
let lines = await errors(undefined, {
  remote: { url: 'https://tracker.test', secret: 'shared' },
}, { fetch: worker, end: Date.parse('2026-11-20T12:00:00Z') })
ok(lines.includes('3 occurrences, 1 bugs'))
ok(lines.includes('Time to fix: no bug resolved in the last 7d'))
ok(lines.at(-1)!.startsWith('Outside services: 0 operations heard from'))
```

## What one person met

An occurrence whose tags name its person (`user_id`) and `space` keeps them as
`reached{person, space}`. `metBy(person, since?, limit?)` from
`@yaks/tracker/met` is the query for what reached one person, and
`metLines(rows, theirs?)` writes those occurrences with the breadcrumbs before
each. With `theirs`, the lines say only what the person did and saw, not the
failure's own words.

```ts
import { metBy, metLines } from '@yaks/tracker/met'
import { equal } from '@yaks/testing'

equal(
  metBy('ada'),
  '.reached.person=ada .error.at>=1-day-ago .order=-error.at .limit=12',
)

let rows = [{
  entity: { eid: 'e1' },
  error: {
    at: '2026-01-01T10:00:00Z',
    message: 'save failed',
    tags: { page: '/shop' },
  },
  breadcrumbs: {
    items: [{
      at: '2026-01-01T09:59:58Z',
      category: 'press',
      message: 'Save',
    }],
  },
}]
equal(metLines(rows), [
  '2026-01-01 10:00:00 /shop: save failed',
  '  2026-01-01 09:59:58 press: Save',
])
```

## Page capture

The browser capture script (`./page`) is woven inline into each page an app
serves (workers/yak/page-script.ts) and into yak.sh's web page (@yaks/web). It
reads its door off its tag's `data-yak-at` and the page's release off
`data-yak-version`, and posts each uncaught error, unhandled rejection, failed
fetch and `console.error` to `<at>api/report`, tagged with the `mechanism` that
caught it and the breadcrumbs before it. The breadcrumbs are the page's trail:
its navigations, its fetches and console errors, each press of a button, link or
other control (its words and the nearest id around it, never a field's value or
anything typed), and the words of each alert or status line (`role=alert`,
`alertdialog`, `status`, `output`) as they change or come into view, never one
still hidden. The trail stays in the page and leaves only with a report, or as
the context the person's Operator reads with what they ask
(`yaks.report-context`). A server that files a failure where it caught it and
answers the page in words can name that occurrence in `x-yak-filed`
(@yaks/workerd/defects `caughtAs`): the page sends its trail for it, the report
door hands it to `Filing.trail` instead of filing anew (`report.ts` `trail`),
and intake adds those breadcrumbs to the occurrence, whichever arrives first. An
error logged to the console goes with its stack and its `cause` chain, as a
server's reporter keeps them. A fetch of the page's own origin that never had an
answer (the server away, the person leaving) is no break, and a caller leaving
its rejection uncaught, handing it to `reportError` or logging it, as itself or
as another error's cause, does not make it one. While the page's client waits
out a dropped connection it raises `yak-reconnecting` (`detail` true, then
false), and the page shows "Reconnecting…" meanwhile. `broken(body)` in
`./report` reads either door's body, the reporter's, the browser's Reporting
API's, or a native shell's (the reporter's, naming itself as `type` and adding
`tags` its door may keep), into breaks, leaving out a no somebody meant
(`meant`: a 4xx whose server marked it `x-yak-refused`, or whose JSON names a
refusal; an empty body, a page, or a code such as `not_found` is a fault) and a
fetch of the page's own origin that had no answer. `door(filing)` is the report
door both serve: it answers 429 while `flooding` (`flood(rate)` counts a key's
passes a minute), and files each admitted break with the release its page named,
else the one `serving` says. The yaks.app report doors classify the sender with
`@yaks/tracker/report-audience` before intake. They count automated reports by
class in Workers Logs (`Automated page reports`) without creating app or
platform bugs. A break on a page one of our own checks opened
(`utm_source=agent-check`) counts there as `check`, and files only a server
failure the page met. The platform admits other captured failures into the
tracker; yak.sh hands them to the host's reporter, which spools them like any
other.

```ts
import { door } from '@yaks/tracker/report'
import { equal } from '@yaks/testing'

let filed: (number | null)[] = []
let report = door({ file: (b) => filed.push(b.version), serving: () => 7 })
let post = (body: unknown) =>
  report(
    new Request('https://box.test/api/report', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )
let answer = await post([{ message: 'a', version: 3 }, { message: 'b' }])
equal(answer.status, 204)
await post({ message: '403 /apply', status: 403 }) // a refusal is no break
equal(filed, [3, 7])
```

`script()` from `@yaks/tracker/script` is that capture script's source, for a
server to weave into a page. Here it runs over a stand-in window:

```ts
import { equal } from '@yaks/testing'
import { script } from '@yaks/tracker/script'

let sent: Blob[] = []
let heard = new Map<string, (event: unknown) => void>()
let window = {
  origin: 'https://ada.test',
  fetch: async () => new Response(),
  console: { error: () => {} },
}
let page = {
  document: {
    currentScript: { dataset: { yakAt: '/shop/', yakVersion: '5' } },
    readyState: 'complete',
    body: { innerText: 'A shop with plenty on the page. '.repeat(4) },
  },
  location: new URL('https://ada.test/shop/'),
  navigator: {
    sendBeacon: (_url: string, body: Blob) => !!sent.push(body),
  },
  self: window,
  globalThis: window,
  addEventListener: (type: string, on: (event: unknown) => void) =>
    heard.set(type, on),
  setTimeout: () => 0,
}
new Function(...Object.keys(page), await script())(...Object.values(page))

heard.get('error')!({
  target: window,
  error: new TypeError('x is undefined'),
  filename: 'https://ada.test/shop/app.js',
  lineno: 12,
})
let { message, version, mechanism } = JSON.parse(await sent[0].text())
equal([message, version, mechanism], ['x is undefined', 5, 'onerror'])
```

A dropped connection or timed-out request that a native iOS shell caught is told
apart by `iosFetchLost` from `@yaks/tracker/transport`:

```ts
import { equal } from '@yaks/testing'
import { iosFetchLost } from '@yaks/tracker/transport'

let lost = 'fetch failed: The network connection was lost.'
equal(iosFetchLost(lost, 'catch'), true)
equal(iosFetchLost(lost, 'onerror'), false)
```

## Frames and code

`stackFrames(stack)` parses Deno/V8 and Firefox/Safari stacks in top-first
order, including causes. It bounds stacks and frames and removes URL query
strings. `error_group` commits parsed text and counts the occurrence without
contacting the code catalog. `error_frames` enriches it separately, so catalog
downtime cannot stall intake or grouping. A temporarily unavailable catalog
keeps the same effect pending and checks again after five seconds without
spending attempts or reporting an outage as another bug. A terminal catalog
error remains failed across restarts until explicitly retried. Editing an
occurrence's stack or commit owes fresh frame resolution without recounting it.

```ts
import { stackFrames } from '@yaks/tracker'
import { equal } from '@yaks/testing'

equal(stackFrames('Error: x\n    at save (file:///app/shop.ts:10:3)'), [
  { file: 'file:///app/shop.ts', line: 10, column: 3, function: 'save' },
])
```

The yak.sh resolver accepts paths only under its repository's Git checkout
roots, or HTTP module URLs at explicitly configured origins. It checks regular
files in `error.commit`, never mutable checkout bytes. It asks the fleet's
`/query` door for the derived file and exported-symbol eids. A module resolves
only when its catalog blob matches that commit; a symbol resolves only by its
exact export name in that module. No catalog record means no link. A known
repository frame is in-app even while its catalog is missing or outdated;
dependencies are not. Non-exported functions and anonymous arrows can resolve a
module only.

`enrichFrames(resolve)` is the step between the two: it parses an occurrence's
stack and hands the frames and `error.commit` to the host's resolver. A stand-in
resolver here marks every frame as the app's:

```ts
import { enrichFrames, type Frame } from '@yaks/tracker'
import { equal } from '@yaks/testing'

let enrich = enrichFrames(async (frames, commit) =>
  frames.map((f) => ({ ...f, app: true, module: commit }))
)
let row = await enrich({
  entity: { eid: 'e1' },
  error: { commit: 'abc' },
  exception: { stack: 'Error: x\n    at save (file:///app/shop.ts:10:3)' },
})
let [frame] = (row.exception as { frames: Frame[] }).frames
equal([frame.function, frame.app, frame.module], ['save', true, 'abc'])
```

`bug.culprit` is the first in-app frame with a resolved symbol. Until one
resolves, `bug.spot` keeps the top in-app frame, or the first text frame when
none is known. Later enrichment fills the culprit and removes its text fallback.
Frames in bundled scripts, such as `/web/app.js`, worker bundles and hosted app
files, stay text in the graph. `bug show --source yaks.app` reads them through
the maps their Worker version shipped with, when the `maps` option names where
those are kept (`./bundled`):

```ts
import { unbundled } from '@yaks/tracker/bundled'
import { equal } from '@yaks/testing'

let maps = {
  'worker.js': {
    version: 3,
    sources: ['shop.ts'],
    names: [],
    mappings: 'AAAA',
  },
}
let [frame] = unbundled(
  [{ file: 'https://app.test/worker.js', line: 1, column: 1 }],
  maps,
)
equal(frame.source, 'shop.ts:1:1')
```

## Bug views

The tracker writes the first error's exception type and value, or its
`error.message` when nothing was thrown, to `doc.title`. A bug's **headline** is
the first line of that title, with terminal colours left out, an address without
its query and an id or a long number cut to its start. Wherever a bug is named
(a list row, a link, a card's bar) it reads as its headline; its page shows the
whole message on a press. `bug.fault` is the grouping key, on the bug's page
behind a press. The `./views` facet exports portable bug and error readings, and
inspector views whose `asks` request the bug's errors. The host answers those
asks and draws each error through the same registry. The count includes trimmed
errors.

A bug draws through `views` in any host of the render registry, here as a
terminal's text. `headline` from `@yaks/tracker/brief` cuts a message to the
headline on its own:

```ts
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { docDoc } from '@yaks/doc'
import { toolsDoc } from '@yaks/tools/vocab'
import { render } from '@yaks/text'
import { trackerDoc } from '@yaks/tracker'
import { headline } from '@yaks/tracker/brief'
import { views } from '@yaks/tracker/views'
import { equal, ok } from '@yaks/testing'

let vocab = loadVocab([kernelDoc, docDoc, toolsDoc, trackerDoc], [
  kernelKeywords,
])
let bug = {
  entity: { eid: 'b1' },
  doc: { title: 'TypeError: missing row\n    second line' },
  bug: { hits: 3 },
}
ok(render(views, bug, 'Page', vocab, {}, 'plain').includes('3 hits'))
equal(headline(bug.doc.title), 'TypeError: missing row')
```

The yak.sh config sets `@yaks/web`’s `with.home` (`title` and `query`) to list
open bugs by descending `bug.hits` (worst first); resolved and archived bugs
remain addressable but leave that list. The yak.sh config enables human ids, so
each bug has an address such as `/B-7`. The same list is available through
`yak --config ~/.yak/tracker.json bug list`.

Notification links use the tracker's `url` option when supplied, for example
`"url": "https://bugs.example.com"` beside `to` and `store`. Without it a link
is the bug's relative path. `code.url` and `code.origins` name the separate code
catalog and its served source origins, not the tracker web.

```ts
import { equal } from '@yaks/testing'
import { occurrences, openBugs } from '@yaks/tracker/views'

equal(openBugs, '.bug.status=open * .order=-bug.hits')
equal(occurrences('bug'), '.error.bug=bug * .order=-error.at')
```

`@yaks/tracker/views` contributes bug and occurrence readings through the host's
shared renderer and inspector contracts. Open bugs are ranked by historical
hits, not retained sample size. A bug's row gives its headline, hits, where it
was thrown, and when it was last and first seen.

A bug page shows when it happened, as a histogram of the retained occurrences
from the first to now; where it ran, as the few values most occurrences share
for each commit, tag and context reference, the rest on a press, and the commit
it was first seen in; the newest occurrence's stack with the app's own frames
marked; and the retained occurrences, newest first, each by its moment, commit
and tags. An occurrence's page shows where it was thrown, its context, its stack
and the breadcrumbs before it.

An occurrence links traces with the same recorded request identity. Without that
identity, it asks for traces of the same store/process, scoped by app and space,
within five minutes of the occurrence; that context is labeled as nearby rather
than causal. Traces are drawn by the host registry: their trees, metrics,
flamegraphs and comparisons belong to
[`@yaks/timing/views`](../timing/README.md#trace-views), not this package.

For a yak.sh browser, configure this package and `@yaks/timing` beside the
browser application and use this home query:

```text
.bug.status=open * .order=-bug.hits
```

The trace list is at `/?.trace`. Missing affected context or missing traces are
stated; they are not inferred from a stack's text.

## The yak.sh role

Copy `box.json` to `~/.yak/tracker.json` and `yak-tracker@.service` to the user
systemd unit directory. The tracker uses `~/.yak/tracker.db`, never `yak.db`.
Its command is
`yak work --config ~/.yak/tracker.json --roles effects,@yaks/tracker,@yaks/mail`:
composition opens graph, effects, intake and outbound mail, with the standard
leases and process wind-down. It imports no web routes.

Those three roles run here in one process: a temporary directory is the spool,
and a `stash` (@yaks/mail) stands in for the mail provider. The `./effects`
handlers are `error_group` and `error_frames` on an occurrence, `bug_settle` on
a resolution, `app_repair` on an archived occurrence of a person's app (a
space's tracker's, which tells its Operator whether the app has an unresolved
error left) and `bug_digest` on the digest's wake. Occurrences that
`error_group` takes together write their bug once, each keeping its own receipt.
The hosted tracker has no frame resolver, so it owes no `error_frames` runs:
grouping writes the frames and the bug's place itself.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { apiDoc } from '@yaks/api/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { trackerDoc } from '@yaks/tracker'
import { computed } from '@yaks/tracker/vocab'
import { effectDoc, effects as registry } from '@yaks/effects'
import { wakeDoc } from '@yaks/wake'
import { stash } from '@yaks/mail'
import { effects as mail } from '@yaks/mail/effects'
import { wake } from '@yaks/tracker/digest'
import { effects } from '@yaks/tracker/effects'
import { files } from '@yaks/tracker/file'
import { report, spool } from '@yaks/tracker/report'
import { service } from '@yaks/tracker/service'
import { equal, ok } from '@yaks/testing'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  toolsDoc,
  apiDoc,
  docDoc,
  mailDoc,
  trackerDoc,
  effectDoc,
  wakeDoc,
], [kernelKeywords])
let fx = registry(vocab, {
  defer: true,
  singleOwner: true,
  write: (b) => g.apply(b, { trusted: true }),
})
let g = graph({ vocab, storage: ram(vocab, { computed }), plugins: [fx] })
let post = stash(), person = crypto.randomUUID()
fx.handle({
  ...effects({ graph: g }, { to: person, from: 'bugs@example.com' }),
  ...mail({ senders: { post } }, { sender: { via: 'post' } }),
})
await g.apply([
  { entity: { eid: person }, email: { address: 'ada@example.com' } },
  wake(Date.now()),
], { trusted: true })

// The watched program reports into the spool, and the tracker admits it.
let dir = await Deno.makeTempDir()
await report(new TypeError('missing row 42'), {
  sink: spool(files(dir).append),
})
await service({ graph: g, config: { tracker: { spool: dir } } })
await fx.work(g)
equal((await g.read('.bug.status=open')).length, 1)

// The wake fires, and the day's digest is mailed.
await g.apply([{
  entity: wake(Date.now()).entity,
  fired: { at: new Date().toISOString() },
}], { trusted: true })
await fx.work(g)
ok(post.sent[0].subject.endsWith('1 new, 0 fixed, 1 open'))
```

Add `"tracker": {"spool": "tracker-spool"}` to the watched graph's config.
`compose()` connects tool, effect, request and duty failures to that spool
without opening the tracker graph. The reporting process stamps its startup
commit and global process eid. A tool preserves the failing call's `$actor`.
Console telemetry remains alongside reporting. Intake commits the full bundles
before acknowledging them; a crash in between resends the same eids.

After copying the template, run `systemctl --user daemon-reload` and enable
`yak-tracker@boot.service`. `yak restart` hands over the primary workers and web
and the active tracker workers and web, each replacement ready before any old
unit is asked to stop. Both tracker workers use the same tracker config and
spool; its leased intake finishes an admitted record before releasing the lease.
A tracker web unit (`yak-tracker-web@.service`, which this package does not
ship) runs
`yak serve --no-duties --share --ready <file> --config ~/.yak/tracker.json`,
independently of intake, and share :5175 with their replacement while it takes
over. Install `packages/cli/yak-unit-handoff.conf` as `handoff.conf` in
`yak-tracker@.service.d` and `yak-tracker-web@.service.d` too, so a direct
`systemctl --user restart` of the only tracker unit warms a peer first
(packages/cli/README.md). No mail recipient is configured by default. The sample
plugin options name yak.sh's checkout and fleet HTTP catalog; adjust `code.cwd`,
`code.url` and served `code.origins` for another machine. No source records are
copied into the tracker. Loading the mail vocabulary alone sends nothing.

## yak.sh delivery

The CLI reporter writes each caught failure to the durable spool, with its
handler and target. The tracker service admits those records into the yak.sh
tracker independently of the remote forwarding loop. When `remote` is
configured, local admission atomically renames an error segment to
`.local.jsonl` and fsyncs the spool directory. That durable receipt survives
restarts and local occurrence retention without recounting. Remote delivery
reads only admitted error records and their request companions through the
Worker's signed platform intake; acknowledgement moves the segment into
filesystem trash only after success. Delivery combines admitted records into
batches of at most 100 bundles, so a flood does not open one TLS connection per
occurrence. Each loop retries on its own clock, so even a stalled remote
connection cannot delay local admission. Sources supplied by a host must support
independent replayable scans; file sources supply `admitted` and `admit`
receipts. A failed delivery leaves its original record for retry and never adds
a delivery error to the same outbox. Immutable global eids make interrupted and
repeated delivery safe.

`service` without a signal makes one pass. Here a stand-in for the Worker
refuses the first delivery, then accepts it and says its bug is resolved:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { apiDoc } from '@yaks/api/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail/vocab'
import { group, trackerDoc } from '@yaks/tracker'
import { computed } from '@yaks/tracker/vocab'
import { files } from '@yaks/tracker/file'
import { report, spool } from '@yaks/tracker/report'
import { service } from '@yaks/tracker/service'
import { equal, throws } from '@yaks/testing'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  toolsDoc,
  apiDoc,
  docDoc,
  mailDoc,
  trackerDoc,
], [kernelKeywords])
let g = graph({ vocab, storage: ram(vocab, { computed }) })
let dir = await Deno.makeTempDir(), eid = crypto.randomUUID()
await report('missing row 42', { eid, sink: spool(files(dir).append) })

let up = false, delivered: string[] = [], theirs: unknown[] = []
let worker = (async (_url: URL, init?: RequestInit) => {
  if (init?.method != 'POST') return Response.json(theirs)
  if (!up) return new Response(null, { status: 503 })
  let rows = JSON.parse(String(init.body)) as { entity: { eid: string } }[]
  delivered.push(...rows.map((row) => row.entity.eid))
  return new Response(null)
}) as typeof fetch
let pass = () =>
  service({ graph: g }, {
    spool: dir,
    remote: { url: 'https://tracker.test', secret: 'shared' },
    fetch: worker,
    log: () => {},
    notice: async () => {},
  })
let segments = (end: string) =>
  [...Deno.readDirSync(dir)].filter((f) => f.name.endsWith(end)).length

await throws(pass, 'refused intake (503)')
equal(segments('.local.jsonl'), 1) // admitted here, still to be delivered
let bug = await group(g, eid)

up = true
theirs = [{
  entity: { eid: bug },
  bug: { last: '2099-01-01T00:00:00Z' },
  resolved: { at: '2099-01-01T00:00:00Z', cause: 'a race', recur: 'no' },
}]
await pass()
equal(delivered, [eid])
equal(segments('.local.jsonl'), 0)
equal((await g.read('.bug.status=resolved')).length, 1)
```

The delivery and standing syncs decide what a failed pass is as the poll below
does (`./outage.ts`): a pass the Worker could not answer for now (`Unavailable`
from `./remote`: a delivery answered 408, 429 or 5xx, or not answered at all; a
read refused 503 or 504) is a log line, and its answering again another. A sync
left unanswered for five minutes (`OUTAGE`) is reported once, by the first
failed pass that finds it so (@yaks/effects/outage). A 429 with `retry-after`
(`Stopped` from `./remote`, the Worker's object past its rows) is an answer, not
an outage: the stop was reported where it happened, as its runaway, so the sync
logs it once, asks nothing until the wait is over, and reports nothing, while
the outbox keeps its captures. A delivery stops at the first batch the Worker
could not answer, the rest left for the next pass, so each pass ends within a
request's minute while the Worker is down. A pass still running after five
minutes has hung on this side: it is reported once as that, never as the Worker
not answering, its signal aborts, and the next pass runs. A pass this side
cannot set up (`Misconfigured` from `./remote`: no address, no secret, or an
address it does not send to; a read refused 500) is reported at once, and once
until a pass ends otherwise; the remote is read at each use, so the pass after a
fix goes out, and logs that the tracker is set up again. Any other failure (a
refusal of what was sent or asked, a bad page, a failure on this side) is
reported at once. Each report is admitted directly to the local tracker as
`Tracker <direction> sync failed: <what failed>`, with the failure as its
`cause`, a flood coalesced, and stays open in the yak.sh tracker's bug list
(`yak --config ~/.yak/tracker.json bug list`).

A **standing pass** reads remote bug marks every thirty seconds and reconciles
matching yak.sh groups by global eid or their fault and app. The Worker owns
resolved, archived, taken and regressed marks; yak.sh retains its own
occurrences and counters. Remote-only bugs are not imported, and newer local
evidence is not closed by an older remote snapshot. A reopening yak.sh grouped
itself keeps its own `regressed` stamp, since the Worker's names the same
reopening on another clock; only a reopening after a resolution yak.sh saw takes
the Worker's. A guarded patch leaves a group changed concurrently for the next
pass.

Both the standing pass and the poll below read what moved, not every bug
(`./poll`'s `since`): each sends the tag of what it last read, a Worker where
nothing moved answers 304, and one where something did names the bugs that moved
(workers/tracker's `GET /bugs?since=`), which are read again by id. A first
read, and one whose tag the Worker no longer knows what moved since, read every
bug.

The heal service opens the platform `./poll` watch on the open bugs in its work
host, and reads a closed bug by id with the watch's `get`, a page of ids to a
request, while work on yak.sh is still open about it. Its watches share
`./poll`'s `changes` feed: one conditional `/changes` read every 30 seconds
names the scopes whose bugs moved. A WebSocket on the same door (`./follow.ts`)
says as the feed moves, and every watch polls then, so a new bug reaches yak.sh
as it is grouped; the 30 seconds find what no open line said. A line that
closes, or answers no clock probe within 30 seconds, is opened again, and one
down for five minutes is reported once. Each watch acknowledges its scope's
version only after reading its bugs successfully. Idle spaces make no bug
requests, and neither does a space the feed says holds no bug, open or closed,
even at start; other first reads and failed reads still fetch the answer. The
feed retains its tag and each scope's version in memory; a restarted follower
reads them afresh. Reads by id remember which bugs a scope does not hold until
its version changes, so work about another tracker's bug causes no repeated
empty reads. On-demand bug lists skip trackers known to have no bugs, open or
closed, using `/scopes?bugs=true`; unknown trackers are still read. Its signed
reads and marks run on a dedicated worker event loop, not alongside the host's
synchronous graph/effect work: signing, fetch, whole-body reads and attempt
deadlines stay together even when the host is CPU-bound. The worker opens no
graph or duties; closing the service terminates its shared worker and rejects
outstanding calls. An unexpected worker failure rejects those calls and the next
poll starts a replacement. `PollOpts.doors` still overrides the transport for an
embedding host or a test. The signed transport starts with a five-second
attempt, then doubles each attempt's allowance within a one-minute request
budget. Every attempt uses a fresh connection and reads the whole body before it
succeeds; a caller's cancellation ends the request immediately. A slow unchanged
read can therefore finish without every attempt cancelling it after five
seconds. Read conflicts (409) retry on fresh connections with increasing pauses,
from 250 ms to two seconds, within that same budget and twelve attempts. A
conflict that persists is an unavailable tracker, as a 503 is; mark responses
are never retried by status.

`poll(remote, query, options)` is that watch. Without `doors` it asks the Worker
through signed requests; here `doors` stand in for it:

```ts
import { equal } from '@yaks/testing'
import { poll } from '@yaks/tracker/poll'
import type { Bundle } from '@yaks/graph'

let rows = [{ entity: { eid: 'b1' }, bug: { fault: 'f' } }]
let marked: unknown[] = []
let open = poll({ url: 'https://tracker.test' }, '.bug.status=open', {
  doors: {
    bugs: async () => ({ ok: true, value: rows }),
    mark: async (...mark) => void marked.push(mark.slice(0, 3)),
  },
})
let answered = await new Promise<Bundle[]>((done) => open.subscribe(done))
equal(answered, rows)
await open.mutate([{ entity: rows[0].entity, taken: { task: 'T-7' } }])
equal(marked, [['b1', 'taken', { task: 'T-7' }]])
open.close()
```

A poll the Worker cannot answer for now (a read refused 503 or 504, see `read`'s
statuses) is a log line, and the next poll tries again. A Worker that has not
answered for five minutes (`OUTAGE`) is reported once, with the last failure as
its cause: when the platform tracker is down, yak.sh is what says so. A poll
still running after five minutes has hung on this side, and is reported once as
that; the next poll runs. A poll this side cannot set up (a read refused 500) is
reported at once, once, and the poll worker is handed the remote with each read,
so a fix reaches the next poll. Any other failed poll (a refusal of what was
asked, an invalid page, a failed worker) is reported at once. The standing pass
reads through the same pages (`./poll`'s `pages`), and both syncs decide through
the same `./outage.ts`.

`./remote` shares the signed transport with the read-through routes. Intake and
bug marks each carry a separate capability, so a reader's ticket cannot submit
errors or mark bugs. yak.sh captures carry `error.tags.source=box`, and a
person's app failures `source=app`; the platform tracker records both, so its
digest covers them. Reports retain their capture time across retries. Host
shutdown waits for every report's durable spool write.

## Bounded trace admission

`./intake` exports `traceBatch` and `reserveTrace` for a host that bounds stored
trace writes. `traceBatch` accepts only complete captures of at most
`TRACE_MAX_BUNDLES` (201) bundles with trace, span, context and independent
metric components. References to the trace and parent spans must stay within the
capture. Unknown properties, identity metadata and write controls are refused.
This deliberately does not limit error intake or yak.sh's portable immutable
intake.

`reserveTrace` keeps pending reservations charged until their host records a
successful delivery's expiry. The
[tracker Worker](../../workers/tracker/README.md) uses this with its
platform-wide authority and durable metadata; no package creates a Worker or
decides which space owns a capture.

```ts
import { equal } from '@yaks/testing'
import { reserveTrace, TRACE_CEILING, traceBatch } from '@yaks/tracker/intake'

let space = crypto.randomUUID(), trace = crypto.randomUUID()
let capture = [
  {
    entity: { eid: trace },
    during: { space },
    trace: { op: 'request', name: 'query', at: '2026-01-01T00:00:00Z' },
  },
  {
    entity: { eid: crypto.randomUUID() },
    during: { space },
    span: { trace, op: 'request', name: 'query' },
    elapsed: { start: 0, ms: 3 },
  },
]
let batch = traceBatch(capture)!
equal([batch.scope == space, batch.cost], [true, 136])
equal(traceBatch(capture.slice(1)), undefined) // a tree without its root
let held = reserveTrace(undefined, Date.now(), batch.cost)
equal(held, { slots: [{ reserved: 136, until: null }] })
equal(reserveTrace(held, Date.now(), TRACE_CEILING), undefined)
```

## Reading remote bugs and traces on yak.sh

The `./routes` facet owns read-through access to the independent
[tracker Worker](../../workers/tracker/README.md). It signs a one-minute
platform-admin ticket on the server and forwards only `/bugs`, `/traces` and
`/trace`. yak.sh keeps no remote bundles. The timing views use the returned
bundles for both sides, label them `box` or `yaks.app`, and keep comparisons
within the selected remote scope and matching request/store context.

Set the Worker's URL and signing secret in this plugin's `with`:

```json
{
  "use": "@yaks/tracker",
  "with": {
    "remote": {
      "url": "https://your-tracker-worker.example",
      "secret": { "secret": "TRACKER_SECRET" }
    }
  }
}
```

Preserve the plugin's other options. The CLI resolves the secret from its vault
each time it is read; never put its value in a config. The secret must match the
Worker's `TRACKER_SECRET`. `./ticket` signs the ticket shared by yak.sh and
Worker authorization.

`sign(access, secret)` from `@yaks/tracker/ticket` makes that ticket, and
`opened(ticket, secret)` reads it back, or `null` under another secret. It
checks the signature only: whoever opens a ticket checks its `exp` and scope.

```ts
import { opened, sign } from '@yaks/tracker/ticket'
import { equal } from '@yaks/testing'

let ticket = await sign(
  { scope: 'platform', person: 'ada', exp: 2_000_000_000 },
  'shared',
)
equal((await opened(ticket, 'shared'))?.scope, 'platform')
equal(await opened(ticket, 'other'), null)
```

`routes` serves the three reads, and `mark` and `retry` from `./remote` write to
the Worker. A stand-in answers for it here:

```ts
import { equal } from '@yaks/testing'
import { mark, retry } from '@yaks/tracker/remote'
import { routes } from '@yaks/tracker/routes'

let asked: string[] = []
let worker = (async (url: URL) => {
  asked.push(url.pathname)
  return Response.json(url.pathname == '/retry' ? { retried: 2 } : [])
}) as typeof fetch
let remote = { url: 'https://tracker.test', secret: 'shared' }

let [traces] = routes({}, { remote }, worker)
let answer = await traces.handle(new Request('http://box/tracker/traces'))
equal(await answer.json(), [])
equal(
  await mark(remote, crypto.randomUUID(), 'resolved', worker, {
    cause: 'a race',
    recur: 'no',
  }),
  true,
)
equal(await retry(remote, 'error_group', worker), 2)
equal(asked, ['/traces', '/resolve', '/retry'])
```

The `tracker_retry` and `tracker_drop` tools put the platform tracker's failed
effect runs back to pending once their cause is fixed, or drop them. Each takes
a handler's name or one run's id.

With `@yaks/timing` composed, open `/?.trace`, choose `yaks.app`, and read
`platform` or supply a space's global eid in **Tracker scope**. The independent
Worker has no directory binding and cannot enumerate spaces. Each list page
contains up to 100 traces; **Older traces** follows the Worker's cursor. Opening
a trace reads every span page before drawing its flamegraph. Comparison uses the
latest hundred traces in that scope. Missing configuration, unavailable
credentials and refused reads show as errors, not empty lists. Tickets never
reach the browser, redirects are refused, and HTTP remote URLs are allowed only
on loopback for local probes.

Bug tools select the platform tracker with `--source yaks.app`; `box` is the
default. Both reads answer `{source: "box" | "yaks.app", rows: [...]}` as text
and `output.value`, including an empty `rows` array when no bugs match. Read
these rows with `valueIn(answer).rows` from `@yaks/tools/value`. Neither read
applies those rows to the yak.sh graph. Remote queries, ordering and limits run
in the Worker before selecting the returned bugs. Remote show takes a global bug
eid, since numbered ids belong to their own store. Resolve, archive and reopen
accept the same source selection, and a resolution carries its explanation to
each store it marks. A yak.sh mark reaches the configured Worker under the bug's
global eid before returning the local patch. Missing credentials, unavailable
transport or a refused remote mark refuse the command without marking the yak.sh
copy. Without a remote configuration, yak.sh marks remain local. A `yaks.app`
mark requires remote configuration and marks the Worker, the platform's tracker
or the space's `--scope` names; the standing pass brings its marks to a matching
yak.sh group without importing remote-only bugs. Retrying a mark is safe,
including when the yak.sh copy is already marked.

A config whose graph holds no bugs of its own, as yak.sh's default yak composes
the tracker's `vocab` and `tools` beside `admin errors`, names `yaks.app` its
`source`: its bug tools read and mark the Worker with no `--source` named.
`bug list` there reads every tracker on yaks.app, the platform's and each
space's the platform lists (`./everywhere`), `--limit` from each; a space
tracker's rows name its space in `$scope`, which `bug show` and the marks take
as `--scope`, and one that could not be read is said in `unread`. It names the
yak.sh tracker's graph as `box`, its base URL, and `--source box` reads that
graph through its `/query` and marks it through its `/apply`, by the references
that graph keeps (`B-7`, a short handle, a title), naming the calling run in
`x-via`. The tracker's `box.json` composes `@yaks/api` with `who` set to
yak.sh's base URL, so its door asks yak.sh who that run is and a mark records
the agent in `by` and its session in `via`, whether it came this way or from
`yak --config ~/.yak/tracker.json`. So one set of tools serves both trackers.
The `code.cwd` option names the checkout a resolution's commits are read from,
so `--since` and `--fix` take a short sha as Git reads it. The `maps` option
names the bucket Worker deploys keep their source maps in
(@yaks/cloudflare/source-maps): `bug show --source yaks.app` then gives each
minified frame its `source`, `path:line:column` at the commit the occurrence's
Worker version was built from (the exception's `sources`), or says in the
exception's `maps` why that version has none. It reads them with Wrangler's own
sign-in, and keeps the versions last read in `~/.cache/yak/source-maps`
(./bundled.ts maps; @yaks/cli lends the reader):

```json
{
  "use": "@yaks/tracker",
  "facets": ["vocab", "tools"],
  "with": {
    "source": "yaks.app",
    "box": "http://127.0.0.1:5175",
    "code": { "cwd": "/home/me/code/yak" },
    "maps": { "account": "<cloudflare account id>", "bucket": "yak-blobs" },
    "remote": {
      "url": "https://tracker.example",
      "secret": { "secret": "TRACKER_SECRET" }
    }
  }
}
```

```sh
yak bug list --source yaks.app --limit 20
yak bug list '.bug.status=resolved' --source yaks.app
yak bug show <global-bug-eid> --source yaks.app
yak bug resolve <global-bug-eid> --source yaks.app --scope <space eid> --broke '…' --cause '…' --fix <sha> --recur '…'
yak bug resolve <global-bug-eid> --source yaks.app --broke '…' --cause '…' --fix <sha> --recur '…'
yak bug show B-7 --source box
yak bug archive <box-bug-id> --source box --reason '…'
yak bug reopen <global-bug-eid> --source yaks.app
```

For an Operator `Slow turn` occurrence, read its timing parts with
`yak tracker turn <turn eid>` under the same tracker config, or the
`tracker_turn` tool on yak.sh's MCP server. Use the occurrence's
`error.tags.turn`, not its session eid. The platform tracker already records the
space and session alongside the timing parts when known, so this read does not
need a browser or a query to every space. Pass `--after` with the returned
`next` eid when there are more parts.

Turns that were not slow have no occurrence to name them. Read them with
`--session <session eid>` or `--phase context` (or both) in place of a turn: the
newest parts of every matching turn come first.

## File spool recovery

A **record** is the immutable bundle array in a complete newline-terminated
JSONL segment. An incomplete segment does not block later complete records. It
stays while its writer may still be filling it; an hour after its last write,
intake moves it to `.trash`. An append whose write fails removes its own segment
and rejects. Intake visits complete records in filename order. A temporary
failure, such as a locked database, leaves that record retryable and does not
block later records in the pass. A graph refusal renames its segment to
`.refused`: its bytes are preserved, but automatic intake no longer offers it.
Repairing a refused record requires inspecting the refusal and its references;
renaming it back without repair repeats the refusal.

With remote delivery configured, successful local admission renames `.jsonl` to
`.local.jsonl`. This is the durable local receipt: retries do not re-admit a
record even if local retention has removed its occurrence. Remote delivery may
trash the segment only after that receipt and a successful remote response. A
remote failure keeps the receipt and does not block local intake. Immutable
occurrence ids make remote redelivery idempotent if acknowledgement fails. Each
pass reports failures after visiting the remaining records; it is not a backlog
size limit. A live stop finishes the record in hand and leaves the rest.

Acknowledged segments remain under the spool's `.trash` directory. Each entry
holds the original bytes in `data` and the original path in `source.json`.
Sampling and grouping never erase that source record. Recovery copies `data`
back to its original segment path; trash has no automatic purge.

```ts
import { equal } from '@yaks/testing'
import { files } from '@yaks/tracker/file'

let dir = await Deno.makeTempDir()
let { append, source } = files(dir)
await append('[{"entity":{"eid":"e1"}}]\n')
await Deno.writeTextFile(`${dir}/0-partial.jsonl`, '[{"entity":')
let records = () => Array.fromAsync(source())
let named = (end: string) =>
  [...Deno.readDirSync(dir)].map((f) => f.name).find((n) => n.endsWith(end))!

let [record] = await records()
equal(record.rows, [{ entity: { eid: 'e1' } }]) // the partial one is not offered
await record.refuse!()
equal((await records()).length, 0)

// Repaired: rename it back, and acknowledge it once admitted.
let refused = named('.refused')
await Deno.rename(
  `${dir}/${refused}`,
  `${dir}/${refused.replace('.refused', '.jsonl')}`,
)
await (await records())[0].ack()
let [entry] = [...Deno.readDirSync(`${dir}/.trash`)]
equal(
  await Deno.readTextFile(`${dir}/.trash/${entry.name}/data`),
  '[{"entity":{"eid":"e1"}}]\n',
)
```

For a bounded recovery check, copy at most the selected complete segments into
an isolated spool and use a scratch graph and transport. Do not rename, delete,
or manually replay the live backlog to infer unattended health. Prove the live
path with a fresh reporter occurrence and read back its remote bug receipt.

## Backup receipts

The platform's tracker watches each nightly backup by what the backup tells it.
`@yaks/tracker/backup` posts one receipt per UTC night, over a binding to the
tracker Worker or its public address, signed with its secret:

```ts
import { receipts } from '@yaks/tracker/backup'
import { bound } from '@yaks/tracker/remote'
import { equal } from '@yaks/testing'

let said: unknown[] = []
let tracker = {
  fetch: async (request: Request) => {
    said.push(await request.json())
    return Response.json({ ok: true })
  },
}
let post = receipts(bound(tracker, 'the tracker secret'))
await post({
  night: '2027-01-05',
  status: 'incomplete',
  expiresAt: '2027-01-09T03:00:00.000Z',
  missing: 1,
  reason: 'one store is too full to snapshot',
})
equal(said.length, 1)
```

A `failed` or `incomplete` receipt files its bug at once, and a `complete` one
resolves nothing. The minute monitor reports what no receipt says: a night with
none once the day after it has ended, and a newest restorable root within two
days of expiring. Nights that passed while the tracker was down, forty at most,
are looked at when it is back. Nothing is reported until `BACKUP_EPOCH` names
the first night expected. The monitor keeps its own clock, so a copy that never
started is reported, but it runs on Cloudflare: losing the account takes it with
the stores it watches, so it can witness nothing for a restore.

A receipt with a `copy` name is another backup's, watched apart from the
platform's and from every other name. `BACKUP_EPOCH` does not apply to it: its
nights are expected from its first receipt on. Its host reports its failures
itself, so its `failed` receipt files nothing and only says the night ran. The
box posts two, `graph` (bin/backup) and `offsite` (bin/offsite.ts). A copy
retired for good needs its name taken out of the tracker's `backup-copies`.

## Hosted in a Worker

`@yaks/tracker/hosted` is a tracker run by a Worker of its own. `Tracker` is one
scope's store as a Durable Object, `worker(env, …)` the doors, queue consumer
and minute monitor in front of them, and `canary` a deploy's side of its canary.
The Worker lends both its mail providers as a `Post`: the plugins its letters
leave through, their graph facets, and the sender used by default. What the
store speaks is a plugin list, `hosted/config.ts`.
[workers/tracker](../../workers/tracker/README.md) is one.

## Limits

This package opens no database and creates no Worker: the host supplies the
graph, the spool and the tracker Worker. It resolves no bug on its own and
writes no letter about one bug. Traces are [@yaks/timing](../timing)'s, and
fixing bugs as they open is [@yaks/heal](../heal)'s.
