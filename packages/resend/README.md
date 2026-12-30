# @yaks/resend

Resend sending, signed delivery receipts, receiving and mail domains, behind the
mail interfaces of [@yaks/host](../host/README.md#mail-senders). Letters and
their delivery outcomes belong to [@yaks/mail](../mail); Resend's email ids stay
inside this package.

## Terms

- A **letter** is one message being sent or received. A **sender** sends one
  (`Sender`, [mail senders](../host/README.md#mail-senders)).
- A **receipt** says which letter Resend carried and the RFC Message-ID it got
  (`receipt()`).
- A **mail domain** is a domain set up to send and receive, with the DNS records
  it needs
  ([hosts that route mail themselves](../host/README.md#hosts-that-route-mail-themselves)).
- A **sending key** may only send; a **`full_access` key** also manages domains
  and reads received mail.

## Send a letter

The `fetch` here and below is a stand-in for Resend's API.

```ts
import { resend } from '@yaks/resend'
import { Unsent } from '@yaks/host/senders'
import { equal, ok, throws } from '@yaks/testing'

let status = 200
let sender = resend({
  token: 'sending-only',
  fetch: async () =>
    status == 200
      ? Response.json({ id: 'api-id' })
      : new Response('{}', { status }),
})
let letter = {
  from: 'hello@books.example',
  to: 'ana@example.com',
  subject: 'Thursday',
  text: 'At seven.',
  html: '<p>At seven.</p>',
}
equal(await sender.send(letter), {})
status = 429
ok(await throws(() => sender.send(letter)) instanceof Unsent)
```

`resend({token, base?, fetch?, tags?})` returns a `Sender`. Supply a separate
`sending_access` key per service. Resend restricts a key to one domain or to
none, so restrict it only for a service that sends from a single domain. A
refused key (401, 403) rejects as `Unsent`, so its letters wait for a repaired
key instead of bouncing. A validation refusal (400, 422) that names a reader, as
Resend answers a letter to example.com, rejects as `Undeliverable`: the letter
bounces with Resend's message as its reason. A dropped connection, a 5xx or a
missing confirmation rejects as `Unsure`, since the letter may have left:
@yaks/mail sends it again only under the same `key`, which Resend takes once.
Any other refusal rejects with the status and Resend's error name, never its
body. The envelope supplies the sender's address, including a customer's
verified custom domain. There is no fixed platform domain.

## Delivery receipts

`Message.id` is the caller's letter UUID. It travels as the `yak_letter` tag;
`event(request, webhookSecret)` verifies Resend's signed, fresh webhook, and
`receipt(event)` returns that UUID, the RFC Message-ID and what became of the
letter: `delivered`, `delayed`, `bounced` (refused by the reader's mail server,
blocked by Resend's suppression list, or failed) or `complained`. Subscribe the
webhook to `email.sent`, `email.delivered`, `email.delivery_delayed`,
`email.bounced`, `email.suppressed`, `email.failed` and `email.complained`: with
`receipts` configured, a letter Resend took is `deliver.accepted` and becomes
`delivered` only when the reader's mail server takes it. The send response's API
email id is never returned as a thread id. A host can route the same verified
receipt into its own graph door. Receipt writes are idempotent and retry when
their letter has not yet committed.

An endpoint verifies the request before reading it:

```ts
import { event, receipt } from '@yaks/resend'
import { toBase64 } from '@yaks/fp'
import { equal } from '@yaks/testing'

let letter = '21491aa7-e2c1-4631-8465-0414f7195261'
let text = new TextEncoder()
let signing = text.encode('a test signing secret')
let raw = JSON.stringify({
  type: 'email.delivered',
  data: {
    email_id: 'provider-only',
    message_id: '<thread@example.com>',
    tags: { yak_letter: letter },
  },
})
let at = String(Math.floor(Date.now() / 1000))
let key = await crypto.subtle.importKey(
  'raw',
  signing,
  { name: 'HMAC', hash: 'SHA-256' },
  false,
  ['sign'],
)
let signed = await crypto.subtle.sign(
  'HMAC',
  key,
  text.encode(`msg_1.${at}.${raw}`),
)
let request = new Request('https://books.example/mail/resend', {
  method: 'POST',
  body: raw,
  headers: {
    'svix-id': 'msg_1',
    'svix-timestamp': at,
    'svix-signature': 'v1,' + toBase64(new Uint8Array(signed)),
  },
})
let verified = await event(request, 'whsec_' + toBase64(signing))
equal(receipt(verified), {
  letter,
  id: 'thread@example.com',
  outcome: 'delivered',
})
```

## As a plugin

Listed in a config, the package lends its host the sender named `resend`
(`./graph`), which `@yaks/mail` selects with `sender: {"via": "resend"}`. Its
options are the sender's: `token`, and `base`, `fetch` and `tags`. The sender
reads them at every letter, so a token set after start-up is used for the next
one, and until there is a token a letter waits. With `receipts`, it also answers
the webhook Resend posts delivery receipts to (`./routes`, default
`POST /mail/resend`), verifies the endpoint's signature, and fills
`mail.message_id` on the letter it names. A receipt counts only where it carries
every one of the sender's `tags`, so several hosts can share one Resend account.
A host that routes receipts itself, such as a Worker, asks the graph facet for
the notices named `resend` instead: they verify a request with the same
`receipts.secret` and answer the receipt and the letter's tags.

```json
{
  "use": "@yaks/resend",
  "with": {
    "token": { "secret": "RESEND_TOKEN" },
    "tags": { "yak_host": "box" },
    "receipts": { "secret": { "secret": "RESEND_WEBHOOK_SECRET" } },
    "domains": { "token": { "secret": "RESEND_DOMAINS_TOKEN" } }
  }
}
```

## Mail domains

`domains({token, base?, fetch?, observe?, clock?})` lends `@yaks/host`'s
`MailDomains` over Resend's Domains API: `setup(name)` adds a domain with
sending and receiving both on, or turns on whichever an existing one lacks;
`read(name)` answers its records, each fully qualified with whether Resend has
`arrived` it, and starts Resend's check when some record has not arrived and
none is being checked; `remove(name)` deletes it. A caller names a domain only
by its name: Resend's id is looked up at each call and never returned. A GET,
PATCH or DELETE that Resend fails on its side is sent up to three times; a POST
is sent once. Managing domains needs a `full_access` key; a sending key is
refused. As a plugin, the graph facet lends these as the mail domains named
`resend`, with the key from `domains.token` read at each call, and `base` and
`fetch` shared with the sender. `./testing` holds `domainsApi()`, a stand-in for
the API that names its records the way Resend does.

```ts
import { domains } from '@yaks/resend/domains'
import { equal } from '@yaks/testing'

let mail = domains({
  token: 'full-access',
  fetch: async (_url, init) =>
    init.method == 'GET' ? Response.json({ data: [] }) : Response.json({
      id: 'domain-1',
      name: 'books.example',
      records: [{
        type: 'TXT',
        name: 'send',
        value: 'v=spf1',
        status: 'not_started',
      }],
    }),
})
equal(await mail.setup('books.example'), {
  name: 'books.example',
  records: [{
    type: 'TXT',
    name: 'send.books.example',
    value: 'v=spf1',
    arrived: false,
  }],
})
```

## Receiving

`received({token, base?, fetch?}, emailId)` retrieves incoming message content
and attachments, and returns one neutral `Incoming` per recipient its To, Cc and
Bcc name or Resend received it for. Download URLs receive no API credential. A
sending-only key cannot retrieve mail; Resend offers no receiving-only API
permission, so a host limited to scoped keys keeps receiving elsewhere.
`verified` is the API's trusted DKIM verdict, which passes only for the From
domain's signature, and `vouched` its DMARC pass; supplied message headers
cannot establish authorship. With `receiving: {token}` among its options, the
`resend` notices answer a signed `email.received` with the `letters` it carried,
read with that key; without it, the event is acknowledged unread. See
[receiving authentication](https://resend.com/docs/api-reference/emails/retrieve-received-email)
and
[API key permissions](https://resend.com/docs/api-reference/api-keys/create-api-key).

```ts
import { received } from '@yaks/resend'
import { equal } from '@yaks/testing'

let letters = await received({
  token: 'full-access',
  fetch: async () =>
    Response.json({
      from: 'Ana <ana@example.com>',
      to: ['inbox@books.example'],
      subject: 'Friday',
      message_id: '<1@example.com>',
      text: 'I will bring bread.',
    }),
}, 'email-1')
equal(letters.map((l) => [l.name, l.from, l.to]), [
  ['Ana', 'ana@example.com', 'inbox@books.example'],
])
```

## Domain work on another machine

A Worker that holds no `full_access` key can leave that work to a machine that
does, **yak.sh**. `queue(bucket)` (`./box-queue`) is the Worker's side: mail
domains and arriving letters that wait in an object bucket as **jobs**. `setup`
and `read` reject with `MailPending` until yak.sh has answered; `remove` is done
once its job is kept, and a later setup of that name waits for it. `door`
(`./box-door`) answers yak.sh's requests over that queue, given the host's
sending keys, DNS and inbox. yak.sh's side is `./service` with
`box: {url, secret, token}`: it polls the Worker at `/mail/resend-box`
(`./box-wire` signs each request), does each job with `token` and posts the
result back. It also mints a sending key for a domain whose records have arrived
(`sendingKeys()` from `./domains`).

```ts
import { MailPending } from '@yaks/host/senders'
import { queue } from '@yaks/resend/box-queue'
import { memoryBucket } from '@yaks/blob/memory'
import { equal, ok, throws } from '@yaks/testing'

let { bucket } = memoryBucket()
let box = queue(bucket)
let name = 'books.example'
ok(await throws(() => box.domains.setup(name)) instanceof MailPending)

let { jobs: [work] } = await box.work()
equal(work.job, { op: 'setup', name })
await box.complete(
  { id: work.id, result: { domain: { name, records: [] } } },
  async () => {},
  async () => {},
)
equal(await box.domains.setup(name), { name, records: [] })
```
