# @yaks/monitor

Watches infrastructure: it runs a command that takes a sample, records it, and
files a repair [task](../task/README.md) for each thing found wrong.

## Terms

- A **monitor** is one watched installation, an entity carrying
  `monitor{at, cursor, facts, active}`: its latest successful sample.
- The **collector** is the command that takes a sample.
- A **sample** (`Sample`) is what the collector prints: a `cursor`, `facts`,
  `checks` (what is failing) and `events` (what happened since the cursor).
- A **finding** (`Finding`) is one entry of `checks` or `events`: `key`,
  `title`, `detail` and an optional ISO timestamp `at`.
- A **repair task** is the task filed for a finding, carrying
  `monitor_finding{monitor, key, firstSeen, lastSeen}`.

## Sampling

The `./service` export runs one collector. The last committed cursor is appended
to the command as one argument, empty on the first run, and the command prints
one JSON object. A single [apply](../graph/README.md#writes-and-reads) records
the sample, its repair tasks and a knock ([@yaks/notify](../notify/README.md))
for the newly opened ones. The knock goes to the operator session of the
configured project, or is held for the project when it has none.

This example's collector is `printf`, which prints a fixed sample:

```ts
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { service } from '@yaks/monitor/service'
import { docs } from '@yaks/monitor/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { projectDoc } from '@yaks/project'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab(
  [kernelDoc, docDoc, projectDoc, taskDoc, notifyDoc, ...docs],
  [kernelKeywords],
)
let g = graph({ storage: ram(vocab), vocab })
await g.apply([{ entity: { eid: 'ops' }, project: {} }])

let sample = JSON.stringify({
  cursor: '1',
  facts: { disk: 0.93 },
  checks: [{ key: 'disk', title: 'disk full', detail: 'Usage passed 90%.' }],
  events: [],
})
// The service polls until its signal aborts, so abort at the first record.
let stop = new AbortController()
let once = {
  ...g,
  apply: async (...args: Parameters<typeof g.apply>) => {
    let wrote = await g.apply(...args)
    stop.abort()
    return wrote
  },
}
await service(
  { graph: once, report: () => stop.abort() },
  {
    name: 'web box',
    project: 'ops',
    notify: 'ops',
    runbook: '/srv/README.md',
    command: ['printf', '%s', sample],
  },
  stop.signal,
)
let filed = await g.read('.monitor_finding&?doc')
equal(filed.map((row) => (row.doc as { title: string }).title), [
  'web box: disk full',
])
```

A check keeps the same key from sample to sample; an event's key identifies one
occurrence and stays the same if it is replayed. A continuing check updates its
repair task. Only an agent completes a repair task. A check that clears and then
recurs reopens a completed one.

## Running it

Run the `@yaks/monitor` service role with one configured collector.

| Option    | Meaning                                                    |
| --------- | ---------------------------------------------------------- |
| `name`    | the monitor's label                                        |
| `project` | the entity id of the project repair tasks are filed under  |
| `notify`  | the entity id of the project whose operator is knocked     |
| `runbook` | the local recovery instructions each repair task points at |
| `command` | the collector: an executable path, then its arguments      |
| `every`   | milliseconds between samples (default 120,000)             |
| `timeout` | milliseconds the collector may run (default 20,000)        |

A collector or graph failure goes to the host's
[reporter](../host/README.md#failure-reporting), and a later sample retries from
the last successful cursor. A collector that runs past `timeout` is reported
when the next sample is late too: one late sample loses nothing, since the next
covers the same events.
