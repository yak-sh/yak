# @yaks/telnyx

Telnyx texting, calls, phone numbers and verified webhook events for
[@yaks/phone](../phone/README.md). The package is the Telnyx side of that
package's interfaces: its `provider` export plugs into it. The host supplies the
credentials and, if it likes, `fetch`; nothing reads the environment.

## Terms

The interfaces and their words are @yaks/phone's: a **sender** hands texts to a
provider and answers a receipt, and `heard(event)` turns a provider's webhook
event into an arrival, an outcome, a ring or an ended call (see
[Sending](../phone/README.md#sending)). A **messaging profile** is Telnyx's
named group of numbers; `profile` is its name.

## Sending

`telnyx({ key, profile, tollFree?, api?, fetch?, observe? })` is a sender over
Telnyx's messaging API. Without `from`, it sends from the first number on the
messaging profile, or with `tollFree` its toll-free number when it has one. A
text with an `agent` goes as RCS, falling back to SMS on a phone without it. An
SMS longer than the ten segments carriers join into one text is cut to fit,
ending with the text's `more` and keeping a short closing paragraph.

```ts
import { telnyx } from '@yaks/telnyx'
import { equal } from '@yaks/testing'

// Telnyx at its HTTP boundary: one profile with one number.
let posted: string[] = []
let fake: typeof fetch = (input) => {
  let url = String(input)
  if (url.includes('/messaging_profiles?')) {
    return Promise.resolve(Response.json({ data: [{ id: 'profile-1' }] }))
  }
  if (url.endsWith('/phone_numbers')) {
    return Promise.resolve(
      Response.json({ data: [{ phone_number: '+12695550100' }] }),
    )
  }
  posted.push(new URL(url).pathname)
  return Promise.resolve(Response.json({ data: { id: 'msg-1' } }))
}

let sender = telnyx({ key: 'k', profile: 'yaks.app', fetch: fake })
equal(await sender.from?.(), '+12695550100')
equal(await sender.send({ to: '+12695550142', text: 'Hi' }), { id: 'msg-1' })
await sender.send({ to: '+12695550142', text: 'Hi', group: ['+12695550143'] })
await sender.send({ to: '+12695550142', text: 'Hi', agent: 'agent-1' })
equal(posted, ['/v2/messages', '/v2/messages/group_mms', '/v2/messages/rcs'])
```

A text with `group` is one group MMS, to at most eight recipients. Telnyx
carries group texts on long codes only, not on toll-free numbers or short codes
([group messaging](https://developers.telnyx.com/docs/messaging/messages/group-messaging)).

A send rejects with @yaks/phone's errors: `Blocked` for the codes in
`TELNYX.blocked` (a number whose registration is not approved, a person who
replied STOP), `Denied` for a 401, `Unsent` for a 429, `Unsure` for a failed
connection or a 5xx, since Telnyx may have taken the text, and otherwise an
`Error` carrying Telnyx's words.

## Receiving

`heard(event)` reads a webhook event that @yaks/hook has verified;
`provider.scheme` selects its Ed25519 verification. A group text's other
participants arrive in `group`. An incoming `call.initiated` is a `ring`, and
`call.hangup` is `ended`.

```ts
import { heard } from '@yaks/telnyx'
import { equal } from '@yaks/testing'

let { outcome } = heard({
  data: {
    event_type: 'message.finalized',
    payload: {
      id: 'msg-1',
      to: [{ status: 'delivery_failed' }],
      errors: [{ code: '40300' }],
    },
  },
})
equal(outcome?.failed?.blocked, true)

let { ring } = heard({
  data: {
    event_type: 'call.initiated',
    payload: {
      call_control_id: 'call-1',
      direction: 'incoming',
      from: '+12695550142',
      to: '+12695550100',
    },
  },
})
equal([ring?.id, ring?.from], ['call-1', '+12695550142'])
```

## Calls

`caller({ key, api?, fetch? })` is Call Control for a number whose voice
connection is a Call Control application: `answer` streams the call's audio both
ways as μ-law (PCMU), the telephone's own, so nothing is transcoded; `reject`
and `hangup` end it, and `held` says whether it is still on. `line` reads and
writes the frames of
[media streaming](https://developers.telnyx.com/docs/voice/programmable-voice/media-streaming).

```ts
import { caller, line } from '@yaks/telnyx'
import { equal } from '@yaks/testing'

let asked: string[] = []
let calls = caller({
  key: 'k',
  fetch: (input) => {
    asked.push(new URL(String(input)).pathname)
    return Promise.resolve(Response.json({}))
  },
})
await calls.answer('call-1', 'wss://example.com/audio')
await calls.hangup('call-1')
equal(asked, [
  '/v2/calls/call-1/actions/answer',
  '/v2/calls/call-1/actions/hangup',
])

equal(line.frame('{"event":"stop"}'), { stop: true })
equal(JSON.parse(line.mark('end')), { event: 'mark', mark: { name: 'end' } })
```

A call a SIP trunk sends elsewhere rings no webhook here: `attests(headers)`
reads its `P-Asserted-Identity` for the number whose full STIR/SHAKEN
attestation Telnyx verified
([`verstat`](https://developers.telnyx.com/docs/voice/stir-shaken/sip-header-parameters)).

```ts
import { attests } from '@yaks/telnyx'
import { equal } from '@yaks/testing'

let said = (verstat: string) =>
  attests({
    'p-asserted-identity':
      `"Ana" <sip:+12695550142@sip.telnyx.com;verstat=${verstat}>`,
  })
equal(said('TN-Validation-Passed'), '+12695550142')
equal(said('TN-Validation-Passed-B'), undefined)
```

## Numbers

`numbers({ key, profile, calls?, api?, fetch? })` is @yaks/phone's `Numbers`
over Telnyx: `find` searches the numbers on offer with their prices, `buy`
orders one onto the messaging profile, `ordered` says whether the account holds
a number yet, `release` gives it back, and `verify` and `verification` file and
check a toll-free verification. An order Telnyx did not answer may have been
placed, so `buy` answers it `pending` and never sends it again; `ordered` finds
the number once it is active. `allow` puts a number with no call route on the
Call Control application named `calls`, and leaves one routed elsewhere as it
is.

```ts
import { numbers } from '@yaks/telnyx'
import { equal } from '@yaks/testing'

let suite = numbers({
  key: 'k',
  profile: 'yaks.app',
  fetch: (input) =>
    Promise.resolve(Response.json(
      String(input).includes('/available_phone_numbers')
        ? {
          data: [{
            phone_number: '+12695550100',
            cost_information: { monthly_cost: '1.00' },
            features: [{ name: 'sms' }],
          }],
        }
        : { data: { id: 'ver-1', verificationStatus: 'Verified' } },
    )),
})
let [offer] = await suite.find({ area: '269' })
equal([offer.number, offer.monthly, offer.sms], ['+12695550100', 1, true])
equal((await suite.verification('ver-1')).status, 'verified')
```

## As a plugin

`@yaks/telnyx/graph` lends its host the phone `telnyx` (@yaks/phone/plugin
`Phone`), a texter which @yaks/phone selects with `sender: {"via": "telnyx"}`.
The config passes this plugin the sender's options and credentials.
`@yaks/telnyx/routes` serves `POST /telnyx/webhook` when the options carry a
`door: {key}`, the key that verifies the webhook.

```ts
import { texters } from '@yaks/telnyx/graph'
import { equal } from '@yaks/testing'

let lent = texters({}, { key: 'k', profile: 'yaks.app' })
equal(Object.keys(lent), ['telnyx'])
equal(lent.telnyx.waiting(), undefined)
```
