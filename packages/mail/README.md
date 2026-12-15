# @yaks/mail

Email storage, incoming-message processing, and outgoing delivery for
[@yaks/graph](../graph/README.md). Use it to record correspondence, send
messages when graph entities are created, or read and answer mail through the
CLI and MCP.

The graph's storage adapter stores messages, addresses, recipients, and delivery
outcomes. This package opens no database of its own. You supply the email
transport; `stash()` provides an in-memory transport for tests and development.
A **bundle** is one entity's components as a JSON object. A **batch** is a list
of bundles applied in one transaction.

## Install

```sh
deno add jsr:@yaks/mail
# or: npx jsr add @yaks/mail
```

## Example: membership and messages

A message is an entity with these components, here about the entity `potluck`
and addressed to the entity `ana`:

```ts
let message = {
  entity: { eid: 'e1' },
  doc: {
    title: 'Potluck Friday',
    body: 'Bring a dish. [Sign up](https://books.example/potluck)',
  },
  mail: { from: 'hello@books.example', target: 'potluck' },
  deliver: { to: 'ana' },
}
```

| Component   | Stored information                                                                                                                                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mail`      | Sender and recipient addresses, time, related entity (`target`), threading fields, Message-ID (arrived with, or given by the transport), verification result, and where an answer goes (`reply_address`, from `Reply-To:`). |
| `email`     | An entity's email address (`address`).                                                                                                                                                                                      |
| `recipient` | An `email` row only a letter names; the `recipients()` plugin marks it, and an app keeps it to its owners and editors (`readers: editor`).                                                                                  |
| `deliver`   | The recipient entity id (`to`) and when the message was handed to the sender (`tried`); requests outgoing delivery.                                                                                                         |
| `delivered` | Delivery time (`at`).                                                                                                                                                                                                       |
| `bounced`   | Failed delivery time and reason (`at`, `reason`).                                                                                                                                                                           |
| `notified`  | When a recipient was notified, by whom, and through which entity (`at`, `by`, `via`).                                                                                                                                       |

The subject and body use `doc{title, body}` from [@yaks/doc](../doc/README.md).
Load that package alongside this one. `mail.target` can refer to any entity, so
a page or task can have related correspondence. `deliver.to` refers to an entity
whose `email.address` is looked up at send time; `mail.to` records the address
used once delivery succeeds.

## Delivery requests

A message with both `mail` and `deliver` requests sending. A message with only
`mail` is stored without sending, as a draft or received message. Received
messages have no `deliver`, so receiving them does not send them back out.

The declared sending handler runs when either `mail` or `deliver` is created, so
adding a recipient to a saved draft sends it. The handler skips a message that
already has `delivered`, `bounced` or `deliver.tried`; retry those by creating a
new message.

Sending is at most once. The handler stamps `deliver.tried` before the message
reaches the transport, so a crash between the send and its outcome leaves a
message with `tried` and no outcome, which is never handed over again. A sender
that knows the message never left rejects with `Unsent` (`@yaks/host/senders`):
the handler gives the claim back, writes the reason to `deliver.waiting` and
fails the run, so the pool hands it over again after `retry.after` (six tries).
The provider senders reject that way for a failed connection and a 429. Each
write owes its delivery in the durable effect pool, so a worker can pick it up
after an outage without rediscovering messages. Exhausted transport failures
remain failed until explicitly retried with `effect retry`.

### Checking or withdrawing a send

Use `deliveryProgress(row, service)` from `@yaks/mail/delivery` on an outgoing
letter or text, including its
`deliver{to, tried, waiting, stopped, unsure,
withdrawn}`, `delivered{at}`, and
`bounced{at, reason}`. It gives a message for the writer and `canWithdraw`. When
the last known-unsent attempt fails, `deliver.stopped` says automatic retries
ended.

Offer Unsend while `canWithdraw` holds. Apply the patch from `withdraw(row)` if
present. Its `$was` competes with the sender's claim. On a stale write, read the
message again to see which won. A withdrawn message keeps its words and
recipient as a draft. Send it later as a new message.

## Delivery after commit

`sending()` registers with [@yaks/effects](../effects/README.md) and calls the
transport after the original transaction commits. It records the outcome through
a second `graph.apply()` call. This makes the outcome available to queries,
subscriptions, and journaling when those plugins are configured. A transport
failure does not roll back the original message. Where the graph keeps no effect
pool, the send is awaited, so a slow transport delays completion of the call;
with one, the send is written down with the message and run by a worker.

This complete in-memory example sends through `stash()`:

```ts
import { effects } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { mailbox, mailDoc, stash } from '@yaks/mail'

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
    entity: { eid: 'message' },
    doc: { title: 'Thursday', body: 'We meet at seven.' },
    mail: { from: 'hello@books.example' },
    deliver: { to: 'ana' },
  },
])
console.log(post.last()?.subject) // Thursday
```

The outcome writer uses `trusted: true` because `delivered` and `bounced`
properties are server-owned. `docs()` supplies the document component
separately; `mailbox()` declares only the six mail components and normalizes
addresses. Pass both `effects` and `sender` to `mailbox()` to enable automatic
sending.

Success writes `delivered{at}`, and the Message-ID the receipt carries as
`mail.message_id`, which is what a reply to the letter threads on. A rejected
send writes `bounced{at, reason}`, unless it was `Unsent`. An `Undeliverable`
rejection, a provider's refusal of an address on the letter, bounces it with
`refused: true` and ends the run; every other bounce also fails the run, so it
reaches the host's reporter. Missing recipient addresses and missing sender
addresses also produce `bounced`.

### The transport is supplied by the caller

```ts
import type { Message, Receipt } from '@yaks/mail'

type Sender = {
  send: (message: Message) => Promise<Receipt>
  waiting?: () => string | undefined
}
```

Credentials, endpoints and HTTP belong to the sender, never to this package.
`stash()` retains messages in `sent`, provides `last()`, and returns receipts
named `stash-1`, `stash-2`, and so on. `stash({ refuse: 'reason' })` simulates
delivery failure. A sender may also say why it cannot send yet, such as a
credential not set, with `waiting()`: a letter then waits instead of being
handed over.

### Named transports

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

### The owner's copy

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

Selecting another transport retains the same durable delivery requests. Owed
letters use the selected sender; `delivered`, `bounced` and `deliver.tried` keep
preventing repeated handovers. No transport failure selects another provider. A
connection failure known to precede sending or an HTTP 429 rejects as `Unsent`;
an ambiguous failure retains the attempted handover.

If the sender is unavailable, the letter records the reason in
`deliver.waiting`. Its queued delivery stays pending without being retried while
that reason still applies. Delivery resumes once a worker has the sender.

### Local delivery

For addresses whose recipients read messages directly from this graph, pass a
local domain:

```ts
import { effects } from '@yaks/effects'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { mailbox, mailDoc, stash } from '@yaks/mail'

let fx = effects(loadVocab([docDoc, mailDoc]))
mailbox({
  domain: 'books.example',
  local: 'books.example',
  sender: stash(),
  effects: fx,
})
```

Recipients at that domain get `delivered` and `mail.to` without a transport
call. Omit `local` when mail for that domain must reach an external mailbox. The
configuration-file form uses `local: true` with `domain`; the direct `mailbox()`
API takes the domain string as `local`.

## Incoming messages

`inbound()` converts a message into a bundle without querying the graph. It
accepts `from`, `to`, and a `headers` object with a `get(name)` method, matching
the relevant parts of a Cloudflare Email Workers message. Parse MIME separately
and supply the resulting text:

```ts
import { inbound } from '@yaks/mail'

let message = {
  from: 'bounces@relay.example',
  to: 'hello@books.example',
  headers: new Headers({
    From: 'Ana <ana@books.example>',
    Subject: 'Thursday',
    'Message-ID': '<message-1@books.example>',
  }),
}
let batch = inbound(message, { text: 'See you at seven.' })
console.log(batch[0].doc) // { title: 'Thursday', body: 'See you at seven.' }
```

The author comes from the `From` header, falling back to the envelope sender.
The subject, Message-ID, and date come from headers. `Arrival` options can
supply an entity id, timestamp, target, reply entity, and verification result.
Defaults use a new UUID and, when no date is supplied, the current time.

### The two questions that need a graph

`arrived()` adds recipient routing, reply lookup, duplicate detection, and
author attribution:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { arrived, mailbox, mailDoc } from '@yaks/mail'

let vocab = loadVocab([docDoc, mailDoc])
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [docs(), mailbox({ domain: 'books.example' })],
})
await g.apply([{ entity: { eid: 'triage' }, doc: { title: 'Triage' } }])

let message = {
  from: 'ana@books.example',
  to: 'hello@books.example',
  headers: new Headers({ Subject: 'Thursday' }),
}
let receive = arrived({ graph: g, domain: 'books.example', triage: 'triage' })
await g.apply(await receive(message, { text: 'See you at seven.' }))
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

`known()` finds a stored message by Message-ID, whether it arrived or this graph
sent it. `arrived()` returns `[]` if that id is already stored, and resolves
`In-Reply-To` to `mail.reply_to` when possible. This duplicate check is a read
before the caller writes, not a uniqueness constraint covering concurrent
arrivals. Messages without a Message-ID cannot be deduplicated this way.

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
default. It accepts the message headers and already parsed body:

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
  `doc{title, body}` + `filed{project, priority: 1}` and an `about` edge from
  the task to the letter. The task's eid derives from the letter (`taskEid` in
  ./work.ts), so a run that is repeated writes nothing new.
- `mail_answered`: once a letter answering it is `delivered`, the task is
  completed. A letter we sent answers one when its `mail.reply_to` names it (a
  reply) or its `mail.target` does (one sent `about` it); `answering` in
  @yaks/mail/answers is that one definition, and `yak admin errors` lists
  unanswered letters by it too.
- `mail_dismissed`: a letter that needs no answer has its task cancelled by
  whoever reads it, and cancelling archives the letter (`archived{at, by, via}`,
  copied from `cancelled`), so `yak admin errors` stops listing it as
  unanswered.

All three are declared with `"option": "local"`, so a graph whose mail a person
reads in a mail client files nothing, and a graph without `task` or
`filed.project` does nothing.

## Pulling from an edge

A graph behind a perimeter cannot be posted to. Its edge keeps what arrived
instead, and `@yaks/mail/service` pulls it: a duty a host runs under the
`@yaks/mail` lease, so one process over the graph pulls at a time. Name the edge
under `pull`:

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

`@yaks/mail/tools` exports `runs()`. A server loading these implementations and
the vocabulary exposes the following CLI commands and corresponding MCP names
with underscores, such as `mail_send`:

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
```

A thread is a message and the messages that answer it, through `reply_to`. `●`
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

Register `invited()` as a `created('member')` handler to create a welcome
message when [@yaks/member](../member/README.md) adds a membership:

```ts
import { effects } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc, docs } from '@yaks/doc'
import { memberDoc } from '@yaks/member'
import { invited, mailbox, mailDoc, stash } from '@yaks/mail'

let vocab = loadVocab([docDoc, mailDoc, memberDoc])
let fx = effects(vocab, { write: (b) => g.apply(b, { trusted: true }) })
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [
    fx,
    docs(),
    mailbox({ domain: 'books.example', sender: stash(), effects: fx }),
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
```

`welcome` can return `null` to skip an invitation. The handler creates a message
about the membership entity with `deliver.to` set to the member's person id. The
normal sending effect handles it, including recording `bounced` if that entity
has no email address.

## Addresses

`canon(domain)` lowercases addresses at the configured domain and removes
underscores from their local part. Other domains are unchanged:

```ts
import { canon } from '@yaks/mail'

let mine = canon('books.example')
mine('Book_Club@Books.Example') // 'bookclub@books.example'
mine('ana@elsewhere.com') // 'ana@elsewhere.com'
```

The underscore rule is this package's Cloudflare-routing compatibility policy.
`mailbox({ domain })` normalizes `email.address`, `mail.from`, and `mail.to`
before storage. Normalization does not impose uniqueness on email entities.

## Bodies

`message()` renders a Markdown body as plain text and HTML. The small renderer
supports paragraphs, headings, bullets, pipe tables, an image on a line of its
own (`![alt](https://…)`), links, bold, italic, and inline code. It escapes
input HTML and emits links only for absolute `http`, `https`, `mailto`, and
`tel` URLs. Relative links remain text. To use another renderer, construct a
`Message` with your own `html` and pass it to a sender directly.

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
with the history's `seen` mark (`seal`, read back by `markOf`) and the message
is sent. A person with no history is sent to at once.

## Exports

The root import `@yaks/mail` provides:

| Exports                                                                                              | Purpose                                                                    |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `mailDoc`, `MAIL`, `EMAIL`, `DELIVER`, `DELIVERED`, `BOUNCED`, `NOTIFIED`                            | Vocabulary and component names.                                            |
| `mailbox`, `Mailbox`                                                                                 | Graph plugin and its options.                                              |
| `sending`, `message`, `addressOf`, `Post`, `Sender`, `Message`, `Receipt`, `Unsent`, `Undeliverable` | Sending handler, message composition, address lookup, and transport types. |
| `post`, `receipted`                                                                                  | Sender selection by name, and a provider's delivery receipt.               |
| `stash`, `Stash`, `Kept`                                                                             | In-memory transport.                                                       |
| `inbound`, `author`, `messageId`, `verdict`, `Received`, `Arrival`, `Head`                           | Incoming-message conversion and header interpretation.                     |
| `arrived`, `wearer`, `named`, `routed`, `known`, `Arrivals`, `Book`                                  | Graph lookups used when receiving.                                         |
| `Reading`, `Read`                                                                                    | What another package makes of an arrival.                                  |
| `pull`, `edge`, `received`, `hookTo`, `messageIdOf`, `Edge`, `Pulled`, `Down`, `Unavailable`, `LATE` | Pulling arrivals from an edge.                                             |
| `invited`, `Invite`, `Welcome`, `Seat`                                                               | Membership invitation handler and types.                                   |
| `canon`, `local`, `at`, `parts`, `address`                                                           | Address parsing and normalization.                                         |
| `html`, `text`, `tokens`, `linkable`, `escape`, `Token`                                              | Body rendering.                                                            |
| `Options`, `Transport`, `Door`, `Pull`                                                               | Plugin configuration types.                                                |

Separate entry points provide `mailDoc` and `docs` from `@yaks/mail/vocab`,
`plugins()` from `@yaks/mail/graph`, `effects()` and `post()` from
`@yaks/mail/effects`, `routes()`, `PATH`, and `Posted` from `@yaks/mail/routes`,
`sentTo()`, `review()`, `seal()`, `seen()` and `markOf()` from
`@yaks/mail/sent`, `service()` and `EVERY` from `@yaks/mail/service`, `runs()`
plus thread helpers from `@yaks/mail/tools`, and from `@yaks/mail/answers` who a
letter that arrived is from (`sender`, `automated`) and the first delivered
reply in its thread (`answers`), which `yak admin errors` times. They are not
root re-exports. Their `host` argument is the process that opened the graph,
represented by the services each function needs; for example, `routes()` needs
`{ graph }`, and `{ graph, config }` to ask the configured packages what an
arrival means.

## What is deliberately not here

The package does not parse MIME, speak IMAP or POP, schedule retries, or manage
credentials. Applications supply those services. A failed message remains
queryable, and a retry is a new message. `deliver.to` is an entity id; the
recipient's address is resolved when sending.

## Integration

Use [@yaks/doc](../doc/README.md) for message text,
[@yaks/effects](../effects/README.md) for sending and invitations, and
[@yaks/member](../member/README.md) when invitations should follow membership
creation. The graph's storage adapter and optional journal retain the data.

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
