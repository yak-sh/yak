# @yaks/cloudflare-mail

Cloudflare Email Sending and Email Routing at the portable mail boundary. It
gives [@yaks/host](../host/README.md#mail-senders) two senders and one reading
of an arriving letter. It holds no graph, server, credential lookup or fixed
sending domain.

| Export                        | What it is                                                |
| ----------------------------- | --------------------------------------------------------- |
| `cloudflare(account)`         | a `Sender` over the account's REST API                    |
| `bound(binding)`              | a `Sender` over the Workers Email Sending binding         |
| `payload(message)`            | the API's request body for a message                      |
| `deliver(account)`            | sends a request body you built yourself                   |
| `configured(options)`         | `cloudflare`, or why it can't send yet                    |
| `received(delivery)`          | an Email Routing delivery as an `Incoming`                |
| `vouched(header, from)`       | whether DMARC passed for the From domain                  |
| `@yaks/cloudflare-mail/graph` | the plugin's senders, mail domains and arrival for a host |

## Retaining inbound mail

`keepMail(objects, mail)` from `@yaks/cloudflare-mail/source` writes a private
capture to the supplied byte store and returns its manifest key. Await it before
acknowledging receipt so a storage failure does not discard the original.

## Sending through the REST API

`cloudflare({account, token, base?, fetch?})` sends each message with one HTTP
call and returns the letter's Message-ID, without angle brackets, for threading.
`base` and `fetch` point a test at a stub.

```ts
import { cloudflare } from '@yaks/cloudflare-mail'
import { equal } from '@yaks/testing'

let urls: string[] = []
let sender = cloudflare({
  account: 'acct',
  token: 'token',
  fetch: (url) => {
    urls.push(url)
    return Promise.resolve(Response.json({
      success: true,
      result: { message_id: '<a1@books.example>' },
    }))
  },
})

let receipt = await sender.send({
  from: 'hello@books.example',
  to: 'ada@example.com',
  subject: 'Thursday',
  text: 'At seven.',
  html: '<p>At seven.</p>',
})
equal(receipt, { id: 'a1@books.example' })
equal(urls, [
  'https://api.cloudflare.com/client/v4/accounts/acct/email/sending/send',
])
```

A failure says whether the letter may have left. An HTTP 429, or a connection
that never reached the API, throws `Unsent`, so the letter is sent again later.
A 5xx, a dropped connection or no answer within a minute throws `Unsure`: the
letter may have left, and Email Sending takes no idempotency key, so it is never
sent again. Any other answer is a refusal. The message carries the status and
the start of the response. Each letter is one request, and `observe` hears how
the API fared ([@yaks/outside](../outside/README.md)).

```ts
import { cloudflare } from '@yaks/cloudflare-mail'
import { Unsent } from '@yaks/host/senders'
import { ok, throws } from '@yaks/testing'

let sender = cloudflare({
  account: 'acct',
  token: 'token',
  fetch: () => Promise.resolve(new Response('slow down', { status: 429 })),
})
let error = await throws(
  () =>
    sender.send({
      from: 'hello@books.example',
      to: 'ada@example.com',
      subject: 'Thursday',
      text: 'At seven.',
      html: '<p>At seven.</p>',
    }),
  'HTTP 429',
)
ok(error instanceof Unsent)
```

`payload(message)` is pure, and `deliver(account)` sends a body you composed, so
a caller can set several recipients or a Reply-To of its own.

```ts
import { payload } from '@yaks/cloudflare-mail'
import { match } from '@yaks/testing'

match(
  payload({
    from: 'hello@books.example',
    to: ['a@example.com', 'b@example.com'],
    subject: 'Thursday',
    text: 'At seven.',
    html: '<p>At seven.</p>',
  }),
  {
    from: { address: 'hello@books.example', name: 'hello' },
    to: ['a@example.com', 'b@example.com'],
    reply_to: 'hello@books.example',
  },
)
```

## Sending through the Workers binding

`bound(binding)` sends through a Worker's Email Sending binding, which carries
its own authorization. The binding's rate-limit refusal throws `Unsent`, and its
internal error or an error with no code `Unsure`. Without a binding, sending
throws.

```ts
import { bound } from '@yaks/cloudflare-mail'
import { equal } from '@yaks/testing'

let sender = bound({
  send: () => Promise.resolve({ messageId: '<b2@books.example>' }),
})
equal(
  await sender.send({
    from: 'hello@books.example',
    to: 'ada@example.com',
    subject: 'Thursday',
    text: 'At seven.',
    html: '<p>At seven.</p>',
  }),
  { id: 'b2@books.example' },
)
```

## Receiving

`received(delivery)` decodes what Email Routing hands a Worker's `email()` into
an `Incoming`: the text, HTML, headers, attachments and the original bytes. It
writes nothing. `verified` is Email Routing's DKIM verdict and `vouched` is its
DMARC pass aligned with the From domain. Both are read from the first
Authentication-Results header only when `mx.cloudflare.net` wrote it, never from
one the sender supplied.

```ts
import { received, vouched } from '@yaks/cloudflare-mail'
import { equal } from '@yaks/testing'

let verdict = 'mx.cloudflare.net; dkim=pass; dmarc=pass header.from=example.com'
let letter = await received({
  from: 'ada@example.com',
  to: 'hello@books.example',
  headers: new Headers({ 'authentication-results': verdict }),
  raw: new Response(
    'From: Ada <ada@example.com>\r\nSubject: Thursday\r\n\r\nAt seven.\r\n',
  ).body!,
})
equal([letter.name, letter.text.trim()], ['Ada', 'At seven.'])
equal([letter.verified, letter.vouched], [true, true])
equal(vouched(verdict, 'ada@elsewhere.example'), false)
```

## In a config

Listed in a config, the package lends its host the sender named `cloudflare`,
which [@yaks/mail](../mail/README.md#choosing-a-sender-by-name) selects with
`sender: {"via": "cloudflare"}`. Its options are `account` and `token`, and
`base` and `fetch`. The sender reads them at every letter, and until both are
set a letter waits.

```json
{
  "use": "@yaks/cloudflare-mail",
  "with": {
    "account": { "secret": "CF_ACCOUNT_ID" },
    "token": { "secret": "CF_EMAIL_TOKEN" }
  }
}
```

A Worker lends it what its runtime holds. Options naming an Email Sending
`binding` add a second sender, `binding`, that sends through it; a letter
bounces where the deploy holds none. They also add mail domains named `binding`:
a domain the account already carries in Email Sending, which has no records for
the host to set up or remove. The arrival named `cloudflare` reads a letter
Email Routing handed the Worker's `email()`.
