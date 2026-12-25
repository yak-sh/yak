# @yaks/pinnacle

Pinnacle texting and authenticated webhook events for
[@yaks/phone](../phone/README.md). The package is the Pinnacle side of that
package's interfaces: its `provider` export plugs into it. The host supplies the
credentials and, if it likes, `fetch`; nothing reads the environment. The words
here (**sender**, receipt, arrival, outcome) are
[@yaks/phone's](../phone/README.md#sending).

## Sending

`pinnacle({ key, number, api?, fetch?, observe? })` is a sender that posts SMS
to `/messages/send/sms`, or RCS with an SMS fallback to `/messages/send/rcs`
when the text names an `agent`. It authenticates with `PINNACLE-API-KEY` and
returns Pinnacle's `messageId` as the receipt's `id`.

```ts
import { pinnacle } from '@yaks/pinnacle'
import { equal } from '@yaks/testing'

let posted: string[] = []
let sender = pinnacle({
  key: 'k',
  number: '+12695550100',
  fetch: (url) => {
    posted.push(new URL(String(url)).pathname)
    return Promise.resolve(Response.json({ messageId: 'msg-1' }))
  },
})
equal(await sender.send({ to: '+12695550142', text: 'Hi' }), {
  id: 'msg-1',
  from: '+12695550100',
})
await sender.send({ to: '+12695550142', text: 'Hi', agent: 'agent-1' })
equal(posted, ['/messages/send/sms', '/messages/send/rcs'])
```

A send rejects with `Denied` for a 401 or 403, `Unsent` for a 429, `Unsure` for
a network failure or a 5xx, since Pinnacle may have taken the text, and
otherwise an `Error`. A text is posted once.

## Receiving

`heard(event)` reads inbound SMS, MMS, RCS text and button replies as an
arrival. A terminal delivery update is an outcome; queued, pending and sent
updates settle nothing, and a fallback's outcome names the original message.
Consent and carrier keywords belong to @yaks/phone.

```ts
import { heard } from '@yaks/pinnacle'
import { equal } from '@yaks/testing'

let { arrival } = heard({
  type: 'MESSAGE.RECEIVED',
  direction: 'INBOUND',
  conversation: { from: '+12695550142', to: '+12695550100' },
  sentAt: '2026-01-01T00:00:00Z',
  message: { id: 'in-1', type: 'RCS_TEXT', text: 'Hi' },
})
equal([arrival?.text, arrival?.rcs], ['Hi', true])

let update = (status: string) =>
  heard({
    type: 'MESSAGE.STATUS',
    direction: 'OUTBOUND',
    status,
    message: { id: 'msg-1' },
  })
equal(update('SENT'), {})
equal(update('DELIVERED'), { outcome: { id: 'msg-1' } })
```

Pinnacle's webhook verification compares the `PINNACLE-SIGNING-SECRET` header
with the webhook's secret before the JSON is parsed; `provider.scheme` supplies
that to [@yaks/hook](../hook/README.md). It is bearer-secret authentication,
with no signed body or timestamp.

[Send SMS](https://docs.pinnacle.sh/api-reference/messages/send-sms),
[Send RCS](https://docs.pinnacle.sh/api-reference/messages/send-rcs),
[Message events](https://docs.pinnacle.sh/webhooks/message-events),
[Webhook authentication](https://docs.pinnacle.sh/guides/messages/receiving).

## As a plugin

`@yaks/pinnacle/graph` lends its host the phone `pinnacle` (@yaks/phone/plugin
`Phone`), a texter which @yaks/phone selects with `sender: {"via": "pinnacle"}`.
The config passes this plugin the sender's options and credentials.
`@yaks/pinnacle/routes` serves `POST /pinnacle/webhook` when the options carry a
`door: {key}`, the webhook's secret.

```ts
import { texters } from '@yaks/pinnacle/graph'
import { equal } from '@yaks/testing'

let lent = texters({}, { key: 'k' })
equal(
  lent.pinnacle.waiting(),
  'waiting for credentials: a pinnacle sender needs number',
)
```
