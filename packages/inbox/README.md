# @yaks/inbox

A person's inbox, as a plugin: the threads waiting on them, in lanes, read from
facts already in the graph. Its policy reads facts and builds queries; it
declares no stored lane or membership. A config that leaves `@yaks/inbox` out of
its plugins loads none of it: no `inbox_summary` read, no inbox tools, views or
letters, and every other plugin works the same.

```json
{
  "use": "@yaks/inbox",
  "with": {
    "person": "<person eid>",
    "from": "inbox@books.example",
    "base": "https://books.example",
    "hour": 9
  }
}
```

Every option is for its [email door](#the-email-door); `"@yaks/inbox"` alone is
the inbox without one.

## Terms

- The **person** is whose inbox is read, an
  [entity](../graph/README.md#data-model).
- A **thread** is one subject and what was said or happened under it. Its
  **root** is the entity the thread is about.
- A thread's **lane** is why it is in the inbox: Needs you, Replies, Updates or
  Recent, in that order of precedence.
- A thread is **blocking** when open work requires the decision or ask it waits
  on.
- **Attention** is what the person did with a thread: opened or archived it.

## Threads and lanes

`threads(rows, reader, search)` is the whole policy as a pure function. A
**row** is `{eid, comps}`, and a **reader** says whom to read for.

```ts
import { type Row, threads } from '@yaks/inbox'
import { equal } from '@yaks/testing'

let rows: Row[] = [{
  eid: 'work',
  comps: {
    task: {},
    filed: { assignee: 'ana' },
    doc: { title: 'Book the hall' },
    created: { at: '2026-10-02T12:00:00.000Z', by: 'agent' },
  },
}]
let [thread] = threads(rows, { actor: 'ana' })
equal([thread.eid, thread.lane, thread.reason, thread.unread], [
  'work',
  'Needs you',
  'assigned to you',
  true,
])
equal(threads(rows, { actor: 'ana' }, { lane: 'Replies' }), [])
equal(
  threads(rows, { actor: 'ana' }, { text: 'hall', direction: 'received' })
    .map((t) => t.eid),
  ['work'],
)
```

## Conversations

A **conversation** is a thread with no other subject: `conversation{}` on a
`doc{title, body}`. The body holds the caller's words verbatim; the title is
their first line. Replies are `comment{target, reply_to}` on that root.

These commands are there when the config's `plugins` lists `@yaks/inbox`:

```sh
yak inbox new "Help me plan this work"
yak inbox new @question.md
```

`inbox_new({text})` returns a conversation bundle. The tool runner writes it as
the caller; the inbox plugin has no person option and never substitutes a
writer. Empty or whitespace-only text is refused. Creation starts no session
itself; answering belongs to the host's session policy.

```ts
import { equal } from '@yaks/testing'
import { loadTools } from '@yaks/graph/tools'
import { inboxDoc } from '@yaks/inbox/vocab'
import { runs } from '@yaks/inbox/tools'
import { argsFor } from '@yaks/cli/grammar'

let tool = loadTools(inboxDoc, runs())[0]
equal(await argsFor(tool, ['Help', 'me', 'plan']), { text: 'Help me plan' })
```

| Export              | Owns                                                                         |
| ------------------- | ---------------------------------------------------------------------------- |
| `.`                 | Thread and attention policy, reader profiles, `inboxDoc`                     |
| `./queries`         | Inbox read queries                                                           |
| `./read`            | `readInbox` and `readThread`, the server reads                               |
| `./vocab`           | `conversation{}`, `inbox_summary`, `mail_notice` and the tool declarations   |
| `./graph`           | The `inbox_summary` view                                                     |
| `./tools`           | `inbox_new`, `inbox_list`, `inbox_archive` and `inbox_open`                  |
| `./views`           | The Inbox a browsing app draws, and its home page                            |
| `./service`         | The email door's letters, as a duty                                          |
| `./letters`         | The email door's letters as policy, for a host with its own clock and writes |
| `./mail`            | The email door's reading of letters that arrive (@yaks/mail `Reading`)       |
| `./actions`         | The actions taken on a card (`InboxAction`), their labels and form fields    |
| `./actions-browser` | Those actions in a page                                                      |

The root's policy exports need no graph or session runtime.

## Listing and archiving

`runs()` from `@yaks/inbox/tools` implements the tools. `inbox_new` and
`inbox_archive` return bundles for the host to apply.

```sh
yak inbox list                      # the caller's threads, blocking first
yak inbox list --lane 'Needs you'
yak inbox list --search dinner --direction received --all
yak inbox archive T-12              # hidden until its next qualifying activity
```

`inbox_list` returns one row per thread, its root, at most `limit` (default 50);
`who` defaults to the caller. `inbox_archive` archives the thread an item is in:
a letter's thread follows its `reply_to` chain to its root, then to what that
root is about.

```ts
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { notifyDoc } from '@yaks/notify'
import { inboxDoc } from '@yaks/inbox/vocab'
import { runs } from '@yaks/inbox/tools'
import { equal } from '@yaks/testing'

let vocab = loadVocab(
  [kernelDoc, provenanceDoc, docDoc, inboxDoc, notifyDoc],
  [kernelKeywords],
)
let g = graph({ vocab, storage: ram(vocab), plugins: [kernel()] })
await g.apply([{ entity: { eid: 'ana' }, doc: { title: 'Ana' } }])
let tools = runs()
let call = async (name: string, args: Record<string, unknown>) =>
  await tools[name]!({ entity: { eid: 'c' }, call: { args } }, g) as Bundle[]

let [said] = await call('inbox_new', { text: 'Plan dinner' })
let [made] = await g.apply([{ ...said, $actor: { by: 'ana' } }])
let item = made.entity.eid
let listed = async () =>
  (await call('inbox_list', { who: 'ana' })).map((b) => b.entity.eid)
equal(await listed(), [item])

await g.apply(await call('inbox_archive', { who: 'ana', item }))
equal(await listed(), [])
```

## What reaches a thread

`threads()` returns one record per thread: `eid`, `row` (root), `latest`,
`messages`, `lane`, `reason`, `blocking`, `at` and `unread`. Unassigned
decisions reach the operator; explicit assignments reach that person. Blocking
threads sort first, then newest qualifying activity.

Replies follow comment reply ancestry to the person's words. On a conversation
the person started, a comment on the root also answers their opening words.
Direct address retains session/claim policy. Session prose answers personal
inputs; instructions, tool traffic and reasoning are excluded. Updates are
completion, failure, stuck and other state marks, or commits on work the person
started or watches. Watching alone does not deliver progress chatter. A
@yaks/notify `notification{to, about}` is an update too, a thread of its own: it
reaches whoever its `to` names, or everyone standing in the project it names,
except whoever wrote it. Recent contains what the person said, started, opened
or decided. Said search includes decision choices; received search excludes the
person's words. Mute wins over direct address.

## Attention

Attention lives on the existing `subscription{actor, target, mode}` row for that
actor and thread. Its `opened{at, by, via}` mark records reading; its
`archived{at, by, via}` mark hides the thread through that instant. Later
qualifying activity resurfaces it without removing the archive mark. An absent
`mode` neither watches nor mutes; clearing watch or mute preserves these marks.
The entity's own `archived{}` keeps meaning the entity is archived. Archived
entities create no Needs you obligation; replies about them remain readable.

`inbox_open` and `inbox_archive` find that row and refresh its mark atomically,
so repeated attention gets a fresh server timestamp. Both accept `who`,
defaulting to the caller. Mail, web and TUI use the same row and canonical
thread subject. Reading and arbitrary edits do not resurface threads. No sweep
is involved.

A person can read as one of a project's people:
`readInbox(graph, vocab,
person, search, project)` and
`readThread(…, root, project)` stand them in it (the reader's `scope`), so what
is addressed to the project reaches them, and its unassigned decisions are
theirs to answer.

A card action is data, and `./actions` names each one:

```ts
import { actionLabel, answerField } from '@yaks/inbox/actions'
import { equal } from '@yaks/testing'

equal(
  actionLabel({ space: 's', kind: 'snooze', target: 't', answer: 'monday' }),
  'Snoozed',
)
equal(answerField('choose'), 'choice')
```

A door that shows only some threads says which in `search.within`: the
components a thread's candidate must hold. `{within: ['task', 'decision']}`
reads the threads of tasks and decisions, and never a conversation's entries.

## Server reads

A **thread summary** is an exact policy record without historical message
bodies. `readInbox` reads metadata on the server and returns the same lanes,
ordering, unread state and blockers as `threads`. Text and direction search read
complete words on the server, then return thread summaries; they never send the
candidate history to a browser.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { readInbox } from '@yaks/inbox/read'
import { equal } from '@yaks/testing'

let v = loadVocab({
  $defs: {
    task: { component: true, type: 'object', properties: {} },
    filed: {
      component: true,
      type: 'object',
      properties: {
        assignee: { type: 'string' },
      },
    },
  },
})
let g = graph({ vocab: v, storage: ram(v) })
await g.apply([{
  entity: { eid: 'work' },
  task: {},
  filed: { assignee: 'person' },
}])
equal((await readInbox(g, v, 'person')).map((t) => [t.eid, t.lane]), [
  ['work', 'Needs you'],
])
```

`readThread(graph, vocab, actor, root)` reads one thread's complete messages,
including archived history, for detail. A digest needs only its selected
root/latest bodies and can get those explicitly. The read interface must be a
Graph read, which folds projections, not a storage transaction's raw read.

The graph facet answers the computed
`inbox_summary{actor, text, direction,
all, lane, thread, threads}` component.
It is not stored policy state. `summaryQuery(actor, search, thread?)` builds its
query. A summary's `messages` is empty; a query naming `thread` carries complete
messages. Its subscription refreshes when inbox policy dependencies change. A
bounded completed-summary working set is reused only while the storage data
revision is unchanged; SQLite observes commits from other connections too.
Stores without a revision token recompute every read. Returned summaries are
isolated from caller mutations. The web host executes it in its ordinary read
worker.

The lower-level `candidates`, `discussion`, `requirements` and `dependents`
query helpers belong to this read implementation. Callers use `readInbox` or
`readThread`, not a second copy of its read pipeline.

`bindActions(root, page, signal)` from `./actions-browser` takes those actions
in a page. It handles the forms of each `[data-inbox-card]` under `root`, writes
the action to the page graph (`actionWords` is that graph's vocabulary) and
shows what happened in the card's `[data-inbox-status]`. Here linkedom is the
page, and a stand-in answers as the host does:

```ts
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { bindActions } from '@yaks/inbox/actions-browser'
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let { document, window } = parseHTML(`<html><body><main>
  <article data-inbox-card="card-1">
    <form data-inbox-action="reply" data-inbox-space="space-ada">
      <input type="hidden" name="reply" value="update-1">
      <textarea name="say"></textarea>
    </form>
    <output data-inbox-status hidden></output>
  </article>
</main></body></html>`)
let sent: Bundle[] = []
let page = {
  mutate: (bundles: Bundle[]) => {
    sent.push(...bundles)
    return Promise.resolve(
      bundles.map((b) => ({ ...b, inboxReceipt: { label: 'Sent' } })),
    )
  },
} as unknown as Client
let done = new AbortController()
bindActions(document.querySelector<HTMLElement>('main')!, page, done.signal)

let form = document.querySelector<HTMLFormElement>('form')!
form.querySelector('textarea')!.value = 'Why this one?'
form.dispatchEvent(
  new window.Event('submit', { bubbles: true, cancelable: true }),
)
equal(sent[0].inboxAction, {
  kind: 'reply',
  space: 'space-ada',
  target: 'update-1',
  answer: 'Why this one?',
})
await Promise.resolve()
equal(document.querySelector('output')!.textContent, 'Sent')
done.abort()
```

## In a browsing app

The `./views` facet is the inbox a browsing app (@yaks/browse, in a browser and
in `yak browse`) draws, and all of it: a config without @yaks/inbox has no inbox
page, tab or count, and no page asks for a thread summary.

- `await inspectViews()`: loads the `Inbox` view of a person (lanes, a search
  over said and received words that can include archived threads, each thread
  opened in place to read and answer, a new conversation) and of a project (one
  line per thread, the whole count above a `limit` from the caller's context).
  Both are @yaks/inspect views written against `io`: every entity in them is
  drawn through the host's shared renderers (`Inbox.List.Tile`, `Inbox.Full`),
  and attention tool calls go out through `io.apply`.
- `home`: the owner's inbox as the app's home page, named Inbox.
- `tabs`: `Inbox` as a tab on each person and project, ahead of the app's own.
- `icons`: the glyph both wear.

The views ask one summary subscription for a list and hold only the root and
newest rows they draw; opening a thread adds one full-thread subscription for as
long as it is open. A home page's or tab's count of unread threads, `waiting`,
reads that same summary, so it never disagrees with the list.

Which threads are open and how the search is switched is page state, kept in a
page graph of the views' own (`front.json`, a @yaks/client over RAM that no
server hears of), so a remount finds it again. What the person types (search
words, replies, a new conversation) is a @yaks/draft draft, kept everywhere.

```ts
import { home, tabs } from '@yaks/inbox/views'
import { equal } from '@yaks/testing'

equal([home.label, home.view], ['Inbox', 'Inbox'])
equal(tabs.map((t) => t.view), ['Inbox'])
```

## The email door

With `person`, `from` and `base`, the inbox reaches a mail client. Its service
(`./service`, a duty) reads the person's inbox on every pass (`every`, ten
seconds by default) and queues a letter for each newly blocking decision. After
`hour` (UTC, default 9) it also queues at most one digest a day; a missed day is
not replayed as a backlog of digests. Alerts and updates are left out unless
`alerts: true` or `updates: true` asks for them. Read, muted and archived
threads do not cross this door. @yaks/mail sends the letters, so the person
needs `email.address`, and the mail plugin its sender and an inbound route or
pull.

`service(host, options, signal)` is the duty itself. It runs passes until the
signal aborts, and an already aborted signal (the default) is one pass:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { taskDoc, tasks } from '@yaks/task'
import { projectDoc } from '@yaks/project'
import { mailDoc } from '@yaks/mail'
import { inboxDoc } from '@yaks/inbox/vocab'
import { service } from '@yaks/inbox/service'
import { equal } from '@yaks/testing'

let vocab = loadVocab(
  [
    kernelDoc,
    provenanceDoc,
    docDoc,
    edgeDoc,
    taskDoc,
    projectDoc,
    mailDoc,
    inboxDoc,
  ],
  [kernelKeywords, edgeKeywords],
)
let g = graph({
  vocab,
  storage: ram(vocab),
  plugins: [kernel(), tasks(), edges(vocab)],
})
await g.apply([
  { entity: { eid: 'ana' }, email: { address: 'ana@example.com' } },
  {
    entity: { eid: 'route' },
    task: {},
    filed: { assignee: 'ana' },
    decision: {
      question: 'Which route?',
      choices: [
        { label: 'Train', description: 'Arrive earlier' },
        { label: 'Bus', description: 'Spend less' },
      ],
      recommended: 'Train',
    },
  },
  { entity: { eid: 'trip' }, task: {} },
  link('trip', 'requires', 'route'),
])
let options = {
  person: 'ana',
  from: 'inbox@books.example',
  base: 'https://books.example',
  hour: 24, // no digest, only the blocking decision's letter
}
await service({ graph: g }, options)
await service({ graph: g }, options)
let letters = await g.read('.mail_notice&.mail&*')
equal(letters.map((l) => [l.mail?.target, l.deliver?.to]), [['route', 'ana']])
```

`./letters` holds the policy: `inboxAt`, `eligible`, `rendered`, `planned` and
`queue`, for hosts supplying their own clocks and writes. It has no transport of
its own. A host that passes after every commit uses `queueing`, which holds the
pass's reads across commits (@yaks/graph/held): each call hears the eids
committed since the last, reads only those, and does nothing when none of its
reads changed. `mail_notice{activity, comment, thread, letter}` keeps the
activity as rendered: on a thread letter it points to the shown comment, on a
digest entry to its thread and digest letter. These snapshots deduplicate queued
mail; they are not conversation or new inbox activity.

The policy is pure, so what a letter says is checked without a transport:

```ts
import { type Row, threads } from '@yaks/inbox'
import { eligible, planned, rendered } from '@yaks/inbox/letters'
import { equal, ok } from '@yaks/testing'

let created = { at: '2026-10-02T12:00:00.000Z', by: 'agent' }
let rows: Row[] = [{
  eid: 'route',
  comps: {
    created,
    doc: { title: 'Route' },
    decision: {
      question: 'Which route?',
      choices: [{ label: 'Train', description: 'Arrive earlier' }],
      recommended: 'Train',
    },
  },
}, {
  eid: 'trip',
  comps: { created, task: {} },
}, {
  eid: 'needs',
  comps: { created, edge: { from: 'trip', to: 'route' }, requires: {} },
}]
let door = {
  person: 'ana',
  from: 'inbox@books.example',
  base: 'https://books.example',
}
let inbox = threads(rows, { actor: 'ana', operator: true })
ok(inbox[0].blocking && eligible(inbox[0], door))
ok(rendered(inbox[0], door).includes('1. Train: Arrive earlier (recommended)'))
let [letter] = planned(inbox, [], door, '2026-10-02T13:00:00.000Z')
equal([letter.deliver, letter.entity.eid == 'route'], [{ to: 'ana' }, false])
```

Thread letters use the previous letter's Message-ID as In-Reply-To. A digest
contains links and a separate reply address for each thread (or shown comment),
so a reply can select a thread without guessing from a digest's subject. The
sender's domain must route those id-shaped addresses to this graph's mail edge.

What comes back is read by the `./mail` facet, which @yaks/mail asks at both of
its receiving doors (@yaks/mail, "What else a letter means"). A reply to the
digest itself is kept as mail, not assigned to an arbitrary thread. A verified
reply from whom a thread letter was sent to, or from the person to a thread's
own address, keeps its envelope and also carries `comment{target, reply_to}`, so
it reaches the same conversation as web and TUI. A reply containing only a
choice number (before quoted text) selects that choice of the thread's open
decision; other words are a custom answer, and out-of-range numbers remain
comments. Answers are attributed to the sender and complete the decision through
the usual task and kernel rules; an already answered or cancelled decision keeps
further replies as comments. Unverified or unknown senders are kept as mail
only, never attributed to the recipient.

A conversation starts when a letter has no `In-Reply-To` or `References`, is
addressed to `from`, and has an author the edge vouched for (`vouched`)
resolving to `person`. The received entity keeps its `mail` envelope and
Message-ID, gains `conversation{}`, and carries the person's full text in
`doc.body` with its first line as `doc.title`. Its `created.by` is the sender,
never the mailbox's operator. Empty text, unverified senders, unknown senders
and other people remain mail only, and a repeated Message-ID creates nothing.

Provenance is checked first, independently of the person: a known session,
effect, call, output or transcript entry as sender, the inbox address as sender,
or `Auto-Submitted` other than `no` is kept as mail only. DKIM authenticates a
sending domain, not whether a person or an automation typed the words. Keep the
arrival endpoint behind a perimeter or configure its `door.secret`; do not let
untrusted callers assert that verdict.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { inboxDoc } from '@yaks/inbox/vocab'
import { reading } from '@yaks/inbox/mail'
import { arrived, mailDoc } from '@yaks/mail'
import { equal } from '@yaks/testing'

let vocab = loadVocab([kernelDoc, provenanceDoc, docDoc, inboxDoc, mailDoc], [
  kernelKeywords,
])
let g = graph({ vocab, storage: ram(vocab), plugins: [kernel()] })
await g.apply([{
  entity: { eid: 'ana' },
  email: { address: 'ana@example.com' },
}])
let receive = arrived({
  graph: g,
  readings: [reading({ person: 'ana', from: 'inbox@example.com' })!],
})
await g.apply(
  await receive({
    from: 'relay@example.com',
    to: 'inbox@example.com',
    headers: new Headers({
      From: 'Ana <ana@example.com>',
      'Message-ID': '<hello@example.com>',
    }),
  }, {
    text: 'Can we plan dinner?\nTomorrow would work.',
    verified: true,
    vouched: true,
  }),
)
let [conversation] = await g.read('.conversation *')
equal(conversation.created?.by, 'ana')
equal(conversation.doc?.title, 'Can we plan dinner?')
```

No probe needs a real address: use @yaks/mail's `stash` transport, which keeps
messages in memory.
