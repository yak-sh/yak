# @yaks/mail

Email as graph data for [@yaks/graph](../graph/README.md): it records letters,
sends them after the write that asks commits, takes in what arrives, and offers
reading and answering them over the CLI and MCP. The graph's storage keeps
everything; this package opens no database, and you supply the sender.

## Terms

A **letter** is an entity with `mail{}`: its envelope, beside `doc{title, body}`
for its subject and body. A letter with `deliver{to}` is **outgoing**. An
**arrival** is a letter that came in from outside.

A **sender** is the object that hands a letter to a provider. What it is handed
is a **message** (`Message`): addresses, subject, text and HTML. `stash()` is a
sender that keeps messages in memory, for tests and development.

An **edge** is a server outside the graph that holds what arrived until the
graph pulls it. A **reading** is another package's say in what an arrival means.

[Entity, bundle, batch and plugin](../graph/README.md#data-model) are
[@yaks/graph](../graph)'s terms;
[effect, handler and pool](../effects/README.md) are
[@yaks/effects](../effects)'s.

## Install

```sh
deno add jsr:@yaks/mail
# or: npx jsr add @yaks/mail
```

## Components

| Component   | Stored information                                                                                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mail`      | Sender and recipient addresses, time, related entity (`target`), threading fields, Message-ID (arrived with, or given by the sender), verification result, and where an answer goes (`reply_address`, from `Reply-To:`).                                                                |
| `email`     | An entity's email address (`address`), and whether an app keeps it to its owners and editors while the rest of the entity stays readable (`private`): `recipients()` writes `true` on a row holding more than an address that a form's `notify` names, and `false` shows it on purpose. |
| `recipient` | An `email` row that is only an address, which a letter's `deliver.to` or a form's `notify` names; the `recipients()` plugin marks it, and an app keeps it to its owners and editors (`readers: editor`).                                                                                |
| `deliver`   | The recipient entity (`to`) and when the letter was handed to the sender (`tried`); asks for the letter to be sent.                                                                                                                                                                     |
| `delivered` | Delivery time (`at`).                                                                                                                                                                                                                                                                   |
| `bounced`   | Failed delivery time and reason (`at`, `reason`).                                                                                                                                                                                                                                       |
| `notified`  | When a recipient was notified, by whom, and through which entity (`at`, `by`, `via`).                                                                                                                                                                                                   |

`doc{title, body}` comes from [@yaks/doc](../doc/README.md), loaded beside this
package. `mail.target` can name any entity, so a page or a task can have
correspondence. `deliver.to` names an entity whose `email.address` is looked up
at send time; `mail.to` records the address used once delivery succeeds.

## Sending a letter

`mailbox()` is the plugin. Given `effects` and a `sender`, it sends each
outgoing letter after its write commits:

```ts
import { effects } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { mailbox, mailDoc, stash } from '@yaks/mail'
import { equal, ok } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc])
let fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
let post = stash()
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [
    fx,
    docs(),
    mailbox({ domain: 'books.example', sender: post, effects: fx }),
  ],
})

await g.apply([
  { entity: { eid: 'ana' }, email: { address: 'ana@books.example' } },
  {
    entity: { eid: 'letter' },
    doc: { title: 'Thursday', body: 'We meet at seven.' },
    mail: { from: 'hello@books.example' },
    deliver: { to: 'ana' },
  },
])
equal(post.last()?.subject, 'Thursday')
let [letter] = await g.get(['letter'])
equal(letter.mail?.to, 'ana@books.example')
ok(letter.delivered)
```

## When a letter is sent

An outgoing letter is sent; a letter with only `mail` is a draft or an arrival,
so receiving one never sends it back out. The sending handler runs once a letter
has both `mail` and `deliver`, so adding `deliver` to a draft sends it. It skips
a letter that already has `delivered`, `bounced` or `deliver.tried`; to try such
a letter again, write a new one.

A letter is delivered at most once. The handler stamps `deliver.tried` before
the sender gets the message, so a crash between the send and its outcome leaves
a letter with `tried` and no outcome. Its own run (`deliver.run`), tried again,
hands it over a second time only to a sender that delivers one key once
(`Sender.once`), under the key of the first handover and within 23 hours of it;
`resend` is one. Any other sender is never handed it again. A sender that knows
the message never left rejects with `Unsent` (`@yaks/host/senders`): the handler
gives the claim back, writes the reason to `deliver.waiting` and fails the run,
so the pool hands it over again after `retry.after` (six tries). The provider
senders reject that way for a connection never made and a 429. A dropped
connection or a 5xx rejects as `Unsure`, since the letter may have left. A
sender that makes one request gets these outcomes from `posted` (`./posted`).

Where a letter may have left and nothing can repeat it (an `Unsure` rejection or
a cut-off handover, with a sender that does not deliver a key once, past the 23
hours, or out of tries), its outcome is unknown: it gets `deliver.unsure` and
`deliver.stopped`, neither `delivered` nor `bounced`, and its run fails, so the
host's reporter hears it in words that carry nothing of the letter.

The handler records the outcome through a second `graph.apply()` call, trusted,
since `delivered` and `bounced` are server-owned, so a failed send does not roll
back the letter. Success writes `delivered{at}`, and the Message-ID the receipt
carries as `mail.message_id`, which a reply threads on. A rejection writes
`bounced{at, reason}`, unless it was `Unsent`. An `Undeliverable` rejection, a
provider's refusal of an address, bounces the letter with `refused: true` and
ends the run; every other bounce also fails the run, so it reaches the host's
reporter. A missing recipient or sender address bounces too. None of this
applies to a repeat of an earlier handover, which is unknown where it cannot go.

Where the graph keeps no effect pool, `apply` waits for the send. With one, the
run is written down with the letter and a worker does it, after an outage too.
Exhausted runs stay failed until `effect retry`.

### Checking or withdrawing a send

`deliveryProgress(row, service)` from `@yaks/mail/delivery` says what the writer
should read about an outgoing letter or text and whether it `canWithdraw`. When
the last known-unsent attempt fails, `deliver.stopped` says automatic retries
ended. `withdraw(row)` is the patch that unsends a letter nothing has taken yet:
its `$was` competes with the sender's claim, so on a stale write, read the
letter again to see which won. A withdrawn letter keeps its words and recipient
as a draft.

```ts
import { deliveryProgress, withdraw } from '@yaks/mail/delivery'
import { equal } from '@yaks/testing'

let queued = { entity: { eid: 'e1' }, mail: {}, deliver: { to: 'ana' } }
equal(deliveryProgress(queued, 'Resend').canWithdraw, true)
let at = '2026-01-01T00:00:00.000Z'
equal(withdraw(queued, at)?.deliver, { withdrawn: at })

let tried = { ...queued, deliver: { to: 'ana', tried: at } }
equal(deliveryProgress(tried, 'Resend').canWithdraw, false)
equal(withdraw(tried), undefined)
```

## Senders

```ts
import type { Message, Receipt } from '@yaks/mail'

type Sender = {
  send: (message: Message) => Promise<Receipt>
  waiting?: () => string | undefined
}
```

Credentials, endpoints and HTTP belong to the sender, never to this package.
`stash()` keeps messages in `sent`, has `last()`, and returns receipts named
`stash-1`, `stash-2` and so on. `stash({ refuse: 'reason' })` fails every send.
A sender may say why it cannot send yet, such as a credential not set, with
`waiting()`: a letter then waits instead of being handed over.

```ts
import { stash } from '@yaks/mail'
import { equal, throws } from '@yaks/testing'

let post = stash()
let message = {
  from: 'hello@books.example',
  to: 'ana@books.example',
  subject: 'Thursday',
  text: 'At seven.',
  html: '<p>At seven.</p>',
}
await post.send(message)
equal(post.sent.length, 1)
await throws(() => stash({ refuse: 'mailbox full' }).send(message), 'full')
```

## Choosing a sender by name

`post(sender, host)` selects a sender by name from `host.senders`, or the
built-in `stash`. A provider's sender is lent by its own plugin, listed in the
config beside this one with the credentials it needs:
[@yaks/resend](../resend/README.md) lends `resend` and
[@yaks/cloudflare-mail](../cloudflare-mail/README.md) lends `cloudflare`. A host
may lend its own, such as a metered sender, through the same interface.

```ts
import { post } from '@yaks/mail'
import { equal } from '@yaks/testing'

equal(post({ via: 'resend' }), { waiting: 'no sender called "resend"' })
let sender = { send: () => Promise.resolve({}), waiting: () => 'no token yet' }
equal(post({ via: 'resend' }, { senders: { resend: sender } }), {
  waiting: 'no token yet',
})
```

So the configuration names the sender's plugin and selects it:

```json
{
  "plugins": [
    {
      "use": "@yaks/resend",
      "with": { "token": { "secret": "RESEND_TOKEN" } }
    },
    { "use": "@yaks/mail", "with": { "sender": { "via": "resend" } } }
  ]
}
```

A sending domain is verified at one provider, so `domains` names the sender for
a letter from each domain verified elsewhere; every other letter goes through
`via`. With
`"sender": { "via": "resend", "domains": { "books.example": "cloudflare" } }`, a
letter from `hello@books.example` leaves through `cloudflare`. A letter whose
own sender cannot send yet waits alone; letters wait as a whole only when no
sender can send.

A message's `to` accepts an address or a list, and `replyAddress` chooses where
replies arrive. `replyTo` remains the RFC Message-ID being answered. A sender
preserves those fields, `cc` and `bcc`.

## Sending for many places

A host that gives its spaces and apps addresses of their own sends through
`sending(host)` (`@yaks/mail/sending`). It picks each letter's provider: the
host's own letters and its places' letters are two kinds, and a letter from a
domain somebody attached leaves through the provider carrying that domain. It
also says which address a place writes from, and sends every letter to one
address on a deployment that must not write to people. The host lends its vault,
its directory's reads and its providers' senders, so this package depends on
none of them.

`noticed` (`@yaks/mail/noticed`) answers a provider's signed notice for such a
host: a receipt goes to the graph named by the tags the letter was sent with,
and letters the provider received go to the host. `platformLetters` and `bounce`
(`@yaks/mail/platform-letter`) write the host's own letters as rows and read
back what became of one.

## The owner's copy

`"bcc": ["owner@example.com"]` beside `sender` Bcc's every letter the graph
sends to somebody else to those addresses, so the owner holds each conversation
its agents start. A letter already to or copied to one of them goes out as
written, never doubled. A letter that arrives answering a Bcc'd one is copied to
the first address by `mail_copy`: sent from the address it arrived at, threaded
on the letter it answers, and beginning with who wrote it. A reply from a `bcc`
address itself is not copied.

`"internal": ["bot.example", "app.example"]` names the domains on the graph's
own side: its own, and a platform its agents check by mail. A letter only to
addresses there is internal mail, so it leaves without the Bcc, and an answer to
it, or one from an address there, is not copied: a test account's letters with
the platform it checks stay in the graph. Mail with anybody else still reaches
the owner.

A provider whose send response carries no RFC Message-ID, as Resend's does not,
returns an empty receipt rather than an API id as `mail.message_id`. Its plugin
can take the provider's signed delivery receipt on a route of its own and fill
`mail.message_id` on the same letter with `receipted(graph, {letter, id})`. A
receipt arriving before its letter is retried rather than discarded.

Such a sender answers `{pending: true}`, and the letter gets `deliver.accepted`
rather than `delivered`. The receipt's `outcome` then settles it: `delivered`
once the reader's mail server takes it, `bounced` when it is refused, blocked or
fails, even after `delivered`, which the bounce removes. A delay is said in
`deliver.waiting`, and a spam report adds `complained{at}`. What a receipt says
of a `cc` or `bcc` address leaves the letter's outcome alone. `unsent(receipt)`
is the failure to report where the provider took a letter and never sent it.

Selecting another sender retains the same durable delivery requests. Owed
letters use the selected sender; `delivered`, `bounced` and `deliver.tried` keep
preventing repeated handovers. No sending failure selects another provider. A
connection failure known to precede sending or an HTTP 429 rejects as `Unsent`;
an ambiguous failure retains the attempted handover.

If the sender is unavailable, the letter records the reason in
`deliver.waiting`. Its queued delivery stays pending without being retried while
that reason still applies. Delivery resumes once a worker has the sender.

## Local delivery

For addresses whose recipients read their letters in this graph, pass a local
domain: a letter to it gets `delivered` and `mail.to` with no sender call. Omit
`local` when mail for that domain must reach an external mailbox. A config file
says `local: true` beside `domain`; `mailbox()` takes the domain string.

```ts
import { effects } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { mailbox, mailDoc, stash } from '@yaks/mail'
import { equal, ok } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc])
let fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
let post = stash()
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [
    fx,
    docs(),
    mailbox({
      domain: 'books.example',
      local: 'books.example',
      sender: post,
      effects: fx,
    }),
  ],
})
await g.apply([
  { entity: { eid: 'ana' }, email: { address: 'ana@books.example' } },
  {
    entity: { eid: 'letter' },
    doc: { title: 'Thursday' },
    mail: { from: 'hello@books.example' },
    deliver: { to: 'ana' },
  },
])
ok((await g.get(['letter']))[0].delivered)
equal(post.sent.length, 0)
```

## Arrivals

`inbound()` converts an incoming email into a bundle without querying the graph.
It accepts `from`, `to`, and a `headers` object with a `get(name)` method,
matching the relevant parts of a Cloudflare Email Workers message. Parse MIME
separately and supply the resulting text:

```ts
import { inbound } from '@yaks/mail'
import { equal } from '@yaks/testing'

let email = {
  from: 'bounces@relay.example',
  to: 'hello@books.example',
  headers: new Headers({
    From: 'Ana <ana@books.example>',
    Subject: 'Thursday',
    'Message-ID': '<message-1@books.example>',
  }),
}
let batch = inbound(email, { text: 'See you at seven.' })
equal(batch[0].doc, { title: 'Thursday', body: 'See you at seven.' })
```

The author comes from the `From` header, falling back to the envelope sender.
The subject, Message-ID, and date come from headers. `Arrival` options can
supply an entity id, timestamp, target, reply entity, and verification result.
Defaults use a new UUID and, when no date is supplied, the current time.

### Filing in a mailbox

`deposit(mailbox, mail)` (`@yaks/mail/arrivals`) files a letter a provider has
read, with its attachments, in the mailbox its host lends. The same letter files
once. `received` does so for letters a provider has already accepted, and writes
to the sender when nobody took any of them. A host refuses an address by
throwing `Refused`. `mailList` (`@yaks/mail/list-tool`) is the tool that reads
an app's letters back.

### Routing, replies and authors

`arrived()` adds recipient routing, reply lookup, duplicate detection, and
author attribution:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { arrived, mailbox, mailDoc } from '@yaks/mail'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc])
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [docs(), mailbox({ domain: 'books.example' })],
})
await g.apply([{ entity: { eid: 'triage' }, doc: { title: 'Triage' } }])

let email = {
  from: 'ana@books.example',
  to: 'hello@books.example',
  headers: new Headers({
    Subject: 'Thursday',
    'Message-ID': '<1@books.example>',
  }),
}
let receive = arrived({ graph: g, domain: 'books.example', triage: 'triage' })
let [letter] = await g.apply(
  await receive(email, { text: 'See you at seven.' }),
)
equal(letter.mail?.target, 'triage')
// the same Message-ID again is already recorded
equal(await receive(email, { text: 'See you at seven.' }), [])
```

`triage` is an existing fallback entity id. `wearer()` finds an entity by its
`email.address`. For the configured domain, `named()` also resolves an address's
local part through `graph.address`: for example, `S-31@books.example` can name
entity S-31 without a separate email record. `routed()` tries the address record
first and then the id. At the configured domain, it falls back from a tagged
address to its base mailbox. The full address with its tag remains in `mail.to`.
An explicit address in `publicAddresses` can route a particular tag to a
dedicated consumer. Unmatched recipients use `triage`, or have no target if it
is omitted.

`known()` finds a stored letter by Message-ID, whether it arrived or this graph
sent it. `arrived()` returns `[]` if that id is already stored, and resolves
`In-Reply-To` to `mail.reply_to` when possible. This duplicate check is a read
before the caller writes, not a uniqueness constraint covering concurrent
arrivals. Letters without a Message-ID cannot be deduplicated this way.

The author is found as a recipient is (`routed()`), and writes the letter:
`$actor.by`, but only when the receiving edge vouched for the From address
(`Arrival.vouched`: DMARC, or DKIM by the From domain, aligned with it). A From
header alone is anyone's to write, so an unvouched letter, like an unknown
sender's, carries an empty `$actor` and stays unattributed rather than being
signed as someone here. `arrived()` also reads the DKIM result from
`Authentication-Results` unless the caller supplies `verified`. A failed result
is recorded as `false`, not grounds for discarding the message.

## The arrival endpoint

`@yaks/mail/routes` exports `routes()`, which provides `POST /mail/inbound` by
default. It accepts the email's headers and already parsed body:

```sh
curl -X POST http://localhost:8000/mail/inbound \
  -H 'content-type: application/json' -H 'authorization: Bearer TOKEN' -d '{
  "from": "bounces@relay.example",
  "to": "ana@books.example",
  "headers": { "From": "Ana <ana@books.example>", "Subject": "Thursday" },
  "text": "See you at seven."
}'
# {"eid":"..."}, or {"eid":null} if that Message-ID was already stored
```

`verified` is an optional top-level boolean when the receiving system supplies a
DKIM result separately, and `vouched` says the edge authenticated the From
address. The edge presents the bearer token `door.secret` names; without one
configured the route answers 401 and records nothing, since a caller who could
post would also say who wrote the letter. `door.path` changes the path, and the
top-level `triage` sets the fallback recipient entity.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail'
import { routes } from '@yaks/mail/routes'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc])
let g = graph({ storage: ram(vocab), vocab })
let [door] = routes({ graph: g }, { door: { secret: 'TOKEN' } })
let post = (token: string) =>
  door.handle(
    new Request('http://box/mail/inbound', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        from: 'bounces@relay.example',
        to: 'ana@books.example',
        headers: { Subject: 'Thursday' },
        text: 'See you at seven.',
      }),
    }),
  )
equal((await post('wrong')).status, 401)
equal((await post('TOKEN')).status, 200)
equal((await g.read('.mail')).length, 1)
```

A plugin entry in a `yak serve` configuration can be, beside
`{"use": "@yaks/cloudflare-mail", "with": {"account": "a1b2", "token": {"secret": "CF_EMAIL_TOKEN"}}}`,
which lends the `cloudflare` sender:

```json
{
  "use": "@yaks/mail",
  "with": {
    "domain": "books.example",
    "local": true,
    "triage": "triage",
    "sender": { "via": "cloudflare" },
    "door": {
      "path": "/mail/inbound",
      "secret": { "secret": "MAIL_DOOR_SECRET" }
    }
  }
}
```

The CLI host resolves `{ "secret": "NAME" }` through
[@yaks/secrets](../secrets); direct TypeScript calls receive strings.
`sender: { "via": "platform" }` selects a sender named `platform` in
[`Host.senders`](../host/README.md#mail-senders). A sender lent under the name
`stash` takes precedence over the built-in one. No sender configuration leaves
outbound requests waiting too. A sender still waiting for its credentials, or a
name nothing lends, writes `deliver.waiting` on every owed letter without
marking it tried. In the pool, that same run remains pending and checks again
after a minute without spending failed attempts. Direct calls without a pool
throw the configuration error. The sender is read on each attempt, so repaired
configuration is used without rebuilding the handler. Successful delivery clears
the waiting reason. A transport rejection records `bounced.reason` and is also
reported, without sending that letter twice. `mail check` reports configuration
problems too.

## A letter to a project is work

Where `local` is set, a letter that arrives for a project is filed as work in
it, the way @yaks/heal files a task for each bug the tracker opens. A session of
the project hears the letter once on its bus (@yaks/session) and marks it
`notified`; the task is what stays behind until somebody answers.

- `mail_task`: an arrival (`mail` with no `deliver`) whose `mail.target` is a
  project, or an address filed under one (`email{address}` + `filed{project}`,
  as hello@yaks.app is filed under the yaks.app project), files `task{}` +
  `doc{title, body}` + `filed{project, priority: 1}` and an `about` link from
  the task to the letter. The task's eid derives from the letter (`taskEid` in
  ./work.ts), so a run that is repeated writes nothing new. A letter with a line
  `About: <eid>` (`subjects`), as the platform's report of a tracked bug ends
  with, links its task to that entity as well. Where an open task is already
  about that entity, the letter joins it: an `about` link and a comment there
  that is also a `knock` at the task, so the session holding it hears now, and
  no second task. Where the letter names a support thread, the comment says how
  to answer it. @yaks/heal reuses a task linked to its bug, so a report that
  arrives both as a letter and as a bug is worked once, whichever comes first. A
  letter from a machine's address (`automated` in @yaks/mail/answers: a
  no-reply, a bounce, a notifier) files none, since nobody can answer it. The
  project still hears it, so a report you send yourself with such a reply
  address is read once and leaves nothing open.
- `mail_answered`: once a letter answering it is `delivered`, the task is
  completed. A letter we sent answers one when its `mail.reply_to` names it (a
  reply) or its `mail.target` does (one sent `about` it); `answering` in
  @yaks/mail/answers is that one definition, and `yak admin errors` lists
  unanswered letters by it too.
- `mail_bounced`: a letter that did not arrive knocks the session that wrote it
  (`created.via`), naming the letter and why.
- `mail_dismissed`: a letter that needs no answer has its task cancelled by
  whoever reads it, and cancelling archives the letter (`archived{at, by, via}`,
  copied from `cancelled`), so `yak admin errors` stops listing it as
  unanswered.

All four are declared with `"option": "local"`, so a graph whose mail a person
reads in a mail client files nothing, and a graph without `task` or
`filed.project` does nothing.

```ts
import { effects } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { docDoc, docs } from '@yaks/doc'
import { taskDoc } from '@yaks/task'
import { projectDoc } from '@yaks/project'
import { mailbox, mailDoc, stash } from '@yaks/mail'
import { effects as mail } from '@yaks/mail/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab(
  [kernelDoc, edgeDoc, docDoc, taskDoc, projectDoc, mailDoc],
  [kernelKeywords, edgeKeywords],
)
let fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
fx.handle(mail({ vocab }, { sender: { via: 'stash' } }))
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [
    fx,
    docs(),
    mailbox({ domain: 'books.example', sender: stash(), effects: fx }),
  ],
})
await g.apply([{
  entity: { eid: 'club' },
  project: {},
  doc: { title: 'Book club' },
}])
await g.apply([{
  entity: { eid: 'letter' },
  doc: { title: 'Which book?', body: 'What are we reading?' },
  mail: { from: 'ana@books.example', target: 'club' },
}], { trusted: true })

let [task] = await g.read('.task&*')
equal(task.doc?.title, 'Letter from ana@books.example: Which book?')
equal(task.filed?.project, 'club')
```

## Pulling from an edge

A graph behind a perimeter cannot be posted to, so an edge keeps what arrived
and `@yaks/mail/service` pulls it: a duty a host runs under the `@yaks/mail`
lease, so one process over the graph pulls at a time. `pull(arrivals, edge)` is
one pass:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { type Edge, mailDoc, pull } from '@yaks/mail'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc])
let g = graph({ storage: ram(vocab), vocab })
let taken: string[] = []
let held: Edge = {
  messages: async () => [{
    id: 'msg:1:<m1@far.example>',
    ts: Date.now(),
    from_header: 'bo@far.example',
    to: 'ana@books.example',
    subject: 'Hello',
    text: 'Are you in?',
  }],
  notified: async (ids) => void taken.push(...ids),
  requests: async () => null,
  processed: async () => {},
}
equal(await pull({ graph: g }, held), { messages: 1, requests: 0 })
equal(taken, ['msg:1:<m1@far.example>'])
equal((await g.read('.mail')).length, 1)
```

Name the edge under `pull` to run it:

```json
{
  "use": "@yaks/mail",
  "with": {
    "domain": "books.example",
    "pull": {
      "url": "https://edge.books.example",
      "token": { "secret": "EDGE_TOKEN" },
      "every": 10000
    }
  }
}
```

The edge holds two trays. `GET /messages?unnotified=1&.dir=in&limit=100` lists
the letters nobody has taken; each is recorded through `arrived()`, and
`POST /messages/notified {ids}` tells the edge they are taken.
`GET /requests?unprocessed=1&limit=100` lists the requests posted to its hook
paths (a 404 means there is no such tray); where the graph declares
[@yaks/hook](../hook/README.md), each becomes a `hook` about the mailbox its
first path segment names (`/hook/books/…` is whoever has `books@<domain>`), and
`POST /requests/processed {ids}` acknowledges them.

Taking is first come, first served at the edge: two graphs must never name the
same edge, and a copy of a config that pulls takes the mail from the graph it
was copied from. Every record is idempotent — a letter by its Message-ID, a
request by the id derived from it — so a crash between recording and
acknowledging only repeats the pull. An item that cannot be recorded stays at
the edge and is tried again.

The pull takes the oldest letters first. An edge that does not answer is tried
again on the next pass. The service logs transient connection failures,
timeouts, HTTP 408, 429 and 5xx responses, and logs recovery when the tray
answers. A letter that waited longer than `LATE` (a minute) reports to telemetry
when recorded, with its Message-ID, wait and the outage cause, unless it arrived
after the previous pass began: then the wait was the process's, stopped or
frozen between passes, and its own stall report says so. An acknowledgement
retry does not repeat that report. Authentication, parsing and recording
failures report immediately. A one-pass host, which has no next pass, reports a
tray it cannot take at once.

## The tools

`@yaks/mail/tools` exports `runs(host, options)`. A server loading them and the
vocabulary offers these CLI commands, and MCP tools named with underscores such
as `mail_send`:

| Tool              | Behavior                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------- |
| `mail show <id>`  | Show a message and its thread; mark the caller's subscription to the thread `opened`.       |
| `mail reply <id>` | Create a threaded reply; mark the caller's subscription to a received thread `archived`.    |
| `mail send`       | Create a message with `deliver`, creating an email entity for an unknown recipient address. |
| `mail check`      | Find received messages with no sender and report unusable sender configuration.             |

```sh
yak mail show E-12
yak mail reply E-12 --body @answer.md
yak mail send ana@books.example 'Thursday' --body 'We meet at seven.'
yak mail send ana@books.example 'The form' --body 'Attached.' \
  --attachments @form.pdf --attachments @license.pdf
```

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { mailbox, mailDoc } from '@yaks/mail'
import { runs } from '@yaks/mail/tools'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc])
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [docs(), mailbox({ domain: 'books.example' })],
})
let args = {
  to: 'ana@books.example',
  subject: 'Thursday',
  body: 'We meet at seven.',
  from: 'hello@books.example',
}
await g.apply(
  await runs().mail_send({ entity: { eid: 'c1' }, call: { args } }, g),
)
equal((await g.read('.mail&.deliver')).length, 1)
equal((await g.read('.email.address=ana@books.example')).length, 1)
```

`mail send` and `mail reply` take `attachments`: an `@path` on the command line,
or the link or address of bytes already in the graph's
[blob store](../blob/README.md). Each file is an `attachment` row whose
`message` is the letter, so `mail show` lists it and a page draws it. The
sending handler reads the bytes before it claims the letter and hands them to
the sender as `Message.attachments`. One letter's files are at most 18 MB
together, and a letter whose file is gone bounces rather than leaving without
it. A graph whose vocabulary has no `attachment.message` refuses files.

A **thread** is a letter and the letters that answer it, through `reply_to`. `●`
means unread, `·` read, and `×` archived. Each mark is removed and added again
in one batch, so a repeated read or answer gets a fresh time. The `opened` and
`archived` components belong to [@yaks/kernel](../kernel/README.md) and are
stored on the caller's [subscription](../notify/README.md), keeping each
reader's attention apart from the message's own state. Compose the kernel and
notify vocabularies: graph admission refuses a component the graph does not
declare. Listing what waits for a reader is [@yaks/inbox](../inbox/README.md)'s.

Replies use the original recipient address as sender for received messages, or
the original sender address when following up on an outgoing message. The reply
subject has one `Re:` prefix. Sending defaults `from` to the `email.address` of
the entity the letter is `about`, such as a project's own, so the answer is
routed back to it; where that entity has none, to the caller's. Both tools
return bundles for the tool runner to apply; the configured sending effect
performs delivery. With `sender: { "via": "stash" }`, the same flow records
outgoing messages in memory.

## Membership invitations

Register `invited()` as a `created('member')` handler to create a welcome letter
when [@yaks/member](../member/README.md) adds a membership:

```ts
import { effects } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { memberDoc } from '@yaks/member'
import { invited, mailbox, mailDoc, stash } from '@yaks/mail'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc, memberDoc])
let fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
let post = stash()
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [
    fx,
    docs(),
    mailbox({ domain: 'books.example', sender: post, effects: fx }),
  ],
})

fx.created(
  'member',
  invited({
    apply: (bundles) => g.apply(bundles),
    welcome: ({ role }) => ({
      from: 'hello@books.example',
      subject: role == 'owner'
        ? 'You run the book club'
        : 'You are in the book club',
      body: 'Welcome. We meet Thursdays.',
    }),
  }),
)

await g.apply([
  { entity: { eid: 'club' }, doc: { title: 'Book club' } },
  { entity: { eid: 'ana' }, email: { address: 'ana@books.example' } },
])
await g.apply([{
  entity: { eid: 'seat' },
  member: { space: 'club', person: 'ana' },
}])
equal(post.last()?.subject, 'You are in the book club')
```

`welcome` can return `null` to skip an invitation. The handler creates a letter
about the membership entity with `deliver.to` set to the member's person id. The
normal sending effect handles it, including recording `bounced` if that entity
has no email address.

## An app's notices

`notices` takes a visitor's request for an app's notices: `subscription` answers
the subscribe, confirm and unsubscribe addresses over the app's graph, its links
sealed by the `seals` the host lends. `notice-post` sends a posted notice to
each confirmed subscriber as a letter, and needs no graph and no secret.

## Addresses

`canon(domain)` lowercases addresses at the configured domain and removes
underscores from their local part. Other domains are unchanged:

```ts
import { canon } from '@yaks/mail'
import { equal } from '@yaks/testing'

let mine = canon('books.example')
equal(mine('Book_Club@Books.Example'), 'bookclub@books.example')
equal(mine('ana@elsewhere.com'), 'ana@elsewhere.com')
```

The underscore rule is this package's Cloudflare-routing compatibility policy.
`mailbox({ domain })` normalizes `email.address`, `mail.from`, and `mail.to`
before storage. Normalization does not impose uniqueness on email entities.

### Mailboxes on a host of many places

A host may give each **space** a subdomain, and hold **apps** inside a space.
`@yaks/mail/mailboxes` reads which of them an address names.
`mailedTo(address,
dir, {domain, slug})` answers `{space, app}`, with `app` null
for the space's own mailbox, or null for nobody's. A letter lands where the web
page at its hostname does: `dir` is the directory the web reads hostnames in.
`heldBy(address, app,
dir, naming)` says whether a letter there reaches one app.

`posting(...)` from `@yaks/mail/posting` is a graph plugin that stamps `from` on
each letter asking to leave. A letter keeps the address it names only when its
store holds that address and the host can send from it. A reply leaves from the
address the letter it answers was written to. `storeDesk(host)` from
`@yaks/mail/store-desk` says which addresses an app's store holds.

### Mail domains

`@yaks/mail/domains` sets up the domains a place has mail at, through the
`MailDomains` of whichever provider carries them (`@yaks/host/senders`).
`attached(ports)` is for a domain a person owns, whose records they write:
`place` chooses the hostname or `mail.<hostname>`, `setUp` and `read` answer its
records or why there are none, and `remove` takes it down. `subdomains(ports)`
is for a place's subdomain of the host's own domain, whose records the host
writes: `used` sets it up at the first letter, `publish` writes records a
provider answered late, and `remove` removes the current name and former ones.

## Bodies

`message()` renders a letter's Markdown body as plain text and HTML, through
`text()` and `html()`. The small renderer handles paragraphs, headings, bullets,
pipe tables, an image on a line of its own (`![alt](https://…)`), links, bold,
italic and inline code. It escapes input HTML and makes links only of absolute
`http`, `https`, `mailto` and `tel` URLs; a relative link stays text. To use
another renderer, build a `Message` with your own `html`.

```ts
import { html, linkable } from '@yaks/mail'
import { equal } from '@yaks/testing'

equal(
  html('Bring **bread** <now>'),
  '<p>Bring <strong>bread</strong> &lt;now&gt;</p>',
)
equal(linkable('https://books.example'), true)
equal(linkable('/potluck'), false)
```

## What a person was sent

Before anyone writes to somebody, they read what that person already got.
`@yaks/mail/sent` reads it: `sentTo(sources, handles)` returns every letter and
text the person was sent, from people, agents and automated mail alike, with
what they said back, oldest first. It covers the last week, or reaches back to
their tenth-last message when that is further (`{days, last}`). `handles` are
eids, addresses or numbers in any mix, widened to every row wearing the same
address or number. A source is anything that answers a query line, such as a
graph or a store's door. A channel is data (`CHANNELS`): the component a message
wears (`mail`, `text`) and where on a person its address lives (`email.address`,
`phone.number`).

`mail send`, `mail reply` and @yaks/phone's `text send` show it first. Their
first call writes nothing and answers with the history and the draft. Call again
with the history's `seen` mark (`seal`, read back by `markOf`) and the letter is
sent. A person with no history is sent to at once. A yaks.app Operator's
`text_send`, `mail_send`, `phone_send`, `gmail_send`, `notification_send` and
`decision_new` do the same.

A source with `messages()` hands over whole messages it picked itself.
`alertsTo` (@yaks/notify/sent) gives one the alerts no kept letter or text
records, such as a browser notification or a question still waiting to go. The
token of a sealed link (`?t=`) is left out of what the writer reads.

The host can lend named `correspondence` readers. The tools resolve local
recipient IDs to addresses, ask the readers for matching sources, and use one
history window and `seen` mark across all sources.

A host can enable `GET /mail/resend` with `sentBridge.secret` in the mail
plugin. `@yaks/mail/sent-box` signs a short-lived ticket for a recipient the
caller has verified. The route returns only delivered letters to that address,
not arbitrary queries, drafts, attachments, or sign-in code letters.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail'
import { markOf, review, seal, seen, sentTo } from '@yaks/mail/sent'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc])
let g = graph({ storage: ram(vocab), vocab })
await g.apply([
  { entity: { eid: 'ana' }, email: { address: 'ana@books.example' } },
  {
    entity: { eid: 'letter' },
    doc: { title: 'Thursday' },
    mail: { from: 'hello@books.example', at: new Date().toISOString() },
    deliver: { to: 'ana' },
  },
])
let history = await sentTo(g, ['ana@books.example'])
equal(history.rows.map((b) => b.entity.eid), ['letter'])
equal(seen(history, undefined), false)
equal(seen(history, seal(history)), true)
equal(markOf(review(history, 'Bring a dish.')), seal(history))
```

## yaks.app's letters

What yaks.app writes its members and owners. Each module takes what it needs of
a deployment's addresses and accounts from its host, so none reads the platform:
the invite and unsubscribe links are [@yaks/directory](../directory/README.md)'s
`letter-links`.

- `letters`: what a space's Operator writes a person by email, in its own voice:
  `signed` and `signedFor`, its sign-off; `invitation`, `confirmation`,
  `contactCode` and `alerted`, the letters' words
- `directory-letter`: `Letter`, one the platform writes through the directory
- `member-letters`, `letters-vocab`: yaks.app's own occasional letter to its
  members, from hello@yaks.app: a `member_letter{}` row's `doc{title, body}`
  sent as a proof to one address (`member_letter_proof{to, at}`) or to every
  member who has not unsubscribed (`member_letter_sent{at}`), each copy the
  reader's own (`{name}`, their invite card at `{invite}`), drawn in yaks.app's
  look (`drawn`) with a one-click unsubscribe (`unsubscribeDoor` at
  `/unsubscribe`, marking `unsubscribed{at}`). The host lends a `Mailroom`
- `owner-news`: what yaks.app's owners hear of people: a sign-up, an invitation,
  a payment. Plan news is `@yaks/billing/plan-news`
- `platform-news`: what yaks.app changed that bears on one space's apps, told to
  that space: `newsBrief` for its Operator on the `platform` channel,
  `newsBlock` for the next write of its connected agent, and `newsDoor`, the
  platform admin's `POST /api/platform-news` (`yak admin news`)
- `outreach`, `outreach-trial`, `outreach-vocab`: what every space's Operator
  would email its people between visits, tried with sending off: `stageOf`,
  `prefix`, `brief`, `asked`, `letters` (pure), and `write` and `collect`, which
  send a trial's batch on the Operator's own model and keep its letters with
  what each Operator was told
- `notices-vocab`: `noticesDoc`, an app's notice subscriptions and letters, and
  `noticeEffects`, the effects an app that keeps them runs
- `mail-request`: an HTTP request sent as a letter from the app's own mailbox
- `mail-senders`: the sending keys of attached domains, kept in the vault
- `sending`: which provider a letter leaves through and which address a place
  writes from, over what a host lends
- `arrivals`: `deposit` and `received`, letters filed in a lent mailbox, and
  `Refused`, thrown for an address that is nobody's
- `noticed`: a provider's signed notice, answered for a host of many graphs
- `list-tool`: `mailList`, the `mail_list` tool
- `platform-letter`: the host's own letters as rows, and `bounce`

A letter is signed by the Operator that writes it:

```ts
import { signed } from '@yaks/mail/letters'
import { equal } from '@yaks/testing'

let space = { slug: 'ada', title: 'Garden', operator: 'Nova' }
equal(signed(space), 'Nova\nGarden’s Operator')
```

## Exports

The root import `@yaks/mail` provides:

| Exports                                                                                              | Purpose                                                                 |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `mailDoc`, `MAIL`, `EMAIL`, `DELIVER`, `DELIVERED`, `BOUNCED`, `NOTIFIED`                            | Vocabulary and component names.                                         |
| `mailbox`, `Mailbox`                                                                                 | Graph plugin and its options.                                           |
| `sending`, `message`, `addressOf`, `Post`, `Sender`, `Message`, `Receipt`, `Unsent`, `Undeliverable` | Sending handler, message composition, address lookup, and sender types. |
| `post`, `receipted`, `unsent`                                                                        | Sender selection by name, and a provider's delivery receipt.            |
| `stash`, `Stash`, `Kept`                                                                             | In-memory transport.                                                    |
| `inbound`, `author`, `messageId`, `verdict`, `Received`, `Arrival`, `Head`                           | Incoming-message conversion and header interpretation.                  |
| `arrived`, `wearer`, `named`, `routed`, `known`, `Arrivals`, `Book`                                  | Graph lookups used when receiving.                                      |
| `Reading`, `Read`                                                                                    | What another package makes of an arrival.                               |
| `pull`, `edge`, `received`, `hookTo`, `messageIdOf`, `Edge`, `Pulled`, `Down`, `Unavailable`, `LATE` | Pulling arrivals from an edge.                                          |
| `invited`, `Invite`, `Welcome`, `Seat`                                                               | Membership invitation handler and types.                                |
| `canon`, `local`, `at`, `parts`, `address`                                                           | Address parsing and normalization.                                      |
| `html`, `text`, `tokens`, `linkable`, `escape`, `Token`                                              | Body rendering.                                                         |
| `Options`, `Transport`, `Door`, `Pull`                                                               | Plugin configuration types.                                             |

Separate entry points provide `mailDoc` and `docs` from `@yaks/mail/vocab`,
`plugins()` from `@yaks/mail/graph`, `effects()` and `post()` from
`@yaks/mail/effects`, `routes()`, `PATH`, and `Posted` from `@yaks/mail/routes`,
`sentTo()`, `review()`, `seal()`, `seen()` and `markOf()` from
`@yaks/mail/sent`, `service()` and `EVERY` from `@yaks/mail/service`, `runs()`
plus thread helpers from `@yaks/mail/tools`, and from `@yaks/mail/answers` who a
letter that arrived is from (`sender`, `automated`) and the first delivered
reply in its thread (`answers`), which `yak admin errors` times.
`@yaks/mail/mailboxes`, `@yaks/mail/posting` and `@yaks/mail/domains` are
described under Addresses. They are not root re-exports. Their `host` argument
is the process that opened the graph, represented by the services each function
needs; for example, `routes()` needs `{ graph }`, and `{ graph, config }` to ask
the configured packages what an arrival means.

`@yaks/mail/listed-vocab` and `@yaks/mail/listed-tools` declare and run
`mail_send` as a connector directory still lists it, over a `Reach` the host
lends. They go at the next listing.

## Limits

The package does not parse MIME, speak IMAP or POP, schedule retries, or manage
credentials. Applications supply those services. A failed letter remains
queryable, and a retry is a new letter. `deliver.to` is an entity id; the
recipient's address is resolved when sending.

## Compatibility

The core uses standard JavaScript and Web APIs and runs on Deno, Node, browsers,
and Cloudflare Workers. Its inbound message types are checked against
`@cloudflare/workers-types` in `conform.ts`.

## What else a letter means

Mail records a letter: its envelope, its words, whom it is for and which letter
it answers. Whether it also starts a conversation, answers a question or
comments on a task is another package's to say, and only at the door, where the
whole message (its headers included) is still in hand.

A package says it through a `./mail` facet, the way an application offers
@yaks/web its page through `./web`: `reading(options)` takes that package's own
options from the config and returns a `Reading`, or nothing. Both receiving
doors, `POST /mail/inbound` and the pull service, ask every configured package
for its reading at their first letter, and `arrived()` asks each reading in
config order. The first that answers says what is recorded in place of the
letter alone; a config that names none records letters and nothing else.

A reading is handed the message, what the caller knew beside it (the parsed
text, a target it named), the letter as mail records it with its `$actor`, the
letter it answers where this graph has one, its author where the address book
knows them, and the address canonicalizer. It returns bundles to apply, or
`undefined` to leave the letter as it is:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { arrived, mailDoc, type Reading } from '@yaks/mail'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, mailDoc])
let g = graph({ storage: ram(vocab), vocab })
let urgent: Reading = ({ letter, message }) =>
  message.headers.get('importance') == 'high'
    ? [{ ...letter, doc: { title: 'URGENT', body: 'Read me first.' } }]
    : undefined
let receive = arrived({ graph: g, readings: [urgent] })
let [letter] = await receive({
  from: 'ana@books.example',
  to: 'hello@books.example',
  headers: new Headers({ Importance: 'high', Subject: 'Thursday' }),
})
equal(letter.doc, { title: 'URGENT', body: 'Read me first.' })
```

[@yaks/inbox](../inbox/README.md)'s email door is one: with the inbox
configured, a verified letter from its person to its address starts a
conversation, and a verified reply to one of its letters answers in that thread.

## Original deliveries

`capture(incoming)` produces a JSON-safe copy of an inbound delivery, including
its envelope, text, HTML, attachment bytes and original `sources` supplied by
the provider. `captured(capture.sources)` and `captured(capture.attachments)`
read those original files back. `capturing(incoming, file)` instead maps each
original file to the reference the caller supplies, for keeping large originals
in separate byte objects. Keep those bytes and their manifest before
acknowledging intake: an app's parsed letter and accepted uploads are
projections of it and may not include everything the sender supplied.

```ts
import { capture, captured } from '@yaks/mail'
import { equal } from '@yaks/testing'

let original = new TextEncoder().encode('From: a@example.com\r\n\r\nHello')
let saved = JSON.stringify(capture({
  from: 'a@example.com',
  to: 'b@example.com',
  headers: new Headers(),
  text: 'Hello',
  attachments: [],
  sources: [{ name: 'message.eml', type: 'message/rfc822', bytes: original }],
}))
equal(captured(JSON.parse(saved).sources)[0].bytes, original)
```
