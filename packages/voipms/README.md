# @yaks/voipms

voip.ms texting transport, account numbers and inbound callbacks for
[@yaks/phone](../phone/README.md). Credentials and `fetch` are lent by the
caller. Nothing reads the environment.

## Terms

- An **account** (`Account`) is a voip.ms sign-in as far as its numbers and
  texts go: it lists them, sends texts and points them.
- **Numbers** (`Numbers`) is our reseller account's client, which also orders,
  cancels and routes numbers.
- A **callback** is the SMS URL voip.ms calls when a number receives a text.
- A **sub-account** is a voip.ms SIP account, which a softphone signs in to and
  which calls out as one number.
- An **arrival** (`Arrival`), a **sender** and a phone's **own** number are
  [@yaks/phone](../phone/README.md)'s.

## Sending and pointing

`voipms({ user, key, number?, api?, fetch?, observe? })` sends SMS or MMS from a
voip.ms account. `user` is the sign-in email and `key` its API password.
`lines()` lists account numbers, each with whether it texts, its description on
the account (`label`) and its SMS URL callback; `point(number, url?)` updates
the SMS callback, or turns it off without a `url`, while preserving the
account's other forwarding settings. `called(query, account)` translates the
callback to an `Arrival` after the host authenticates its URL. The callback
names no pictures (its variables are `{ID}`, `{FROM}`, `{TO}`, `{MESSAGE}` and
`{TIMESTAMP}`), so the account holding the number is asked for them by the
text's `{ID}`: `media(id)`, voip.ms's `getMediaMMS`, which answers `invalid_mms`
for a text without any. Every callback a number was ever pointed with carries
the `{ID}`, so no number needs pointing again. The pictures come without a type;
the file says it when it is fetched.

The API's address and parameters are voip.ms's; `fetch` answers here as voip.ms
would:

```ts
import { voipms } from '@yaks/voipms'
import { equal } from '@yaks/testing'

let asked: string[] = []
let line = voipms({
  user: 'ada@example.com',
  key: 'api password',
  fetch: (url) => {
    let method = new URL(String(url)).searchParams.get('method')!
    asked.push(method)
    return Promise.resolve(Response.json({
      status: 'success',
      sms: 41,
      dids: [{ did: '2695550100', sms_enabled: '1', description: 'Office' }],
    }))
  },
})
equal(await line.lines(), [
  { number: '+12695550100', sms: true, label: 'Office' },
])
equal(await line.from(), '+12695550100') // the first number that texts
equal(await line.send({ to: '+12695550142', text: 'Hi' }), { id: '41' })
await line.point!('+12695550100', 'https://a.test/voipms/key')
equal(asked.at(-1), 'setSMS')
```

## Receiving

`called` reads the callback's query:

```ts
import { called } from '@yaks/voipms'
import { equal } from '@yaks/testing'

let arrival = await called(
  new URLSearchParams(
    'id=77&from=2695550142&to=2695550100&message=Tuesday%20works',
  ),
  {
    media: (id) =>
      Promise.resolve([{ url: `https://voip.ms/${id}.jpg`, type: '' }]),
  },
)
equal([arrival?.from, arrival?.text], ['+12695550142', 'Tuesday works'])
equal(arrival?.media.map((m) => m.url), ['https://voip.ms/77.jpg'])
```

## Delivery

A text goes at most once. voip.ms often takes a text and answers after the
call's 15 seconds are up, or its answer is lost (a dropped connection, a 5xx, a
page with no status). The text is then never handed over again: whether it went
is what voip.ms lists as sent from that number to that person since the send
began (`getSMS`, or `getMMS` for a long one, in UTC), asked at once. A text it
lists is delivered with its id; one it does not list yet fails as `Unsure`
(@yaks/host/senders), and `went(text, since)` asks the same list later, as
@yaks/phone does every minute for an hour while voip.ms lags.

`delivered` means voip.ms took the text, not that a phone received it. voip.ms
sends no delivery report. Each text `getSMS` and `getMMS` list has a
`carrier_status`, such as `Message delivered to handset.` or `undelivered`, but
`undelivered` does not show that a text failed: on 2026-11-23 a text listed so
had reached another of our numbers two seconds after it was sent. Bouncing a
text on it would offer to send again what the person already has, so nothing
here reads it.

`sent(since)` lists every text the account sent since then, SMS and MMS, from
any of its numbers and by any program, each as `{id, at}` with the id its
receipt gave. voip.ms often takes five to ten seconds to answer.

voip.ms allows 100 texts a day through its API by default, raises that on
request, and does not cap texts sent in its portal. This is from a web search's
summary of its wiki ([SMS-MMS](https://wiki.voip.ms/article/SMS-MMS),
[API Overview](https://wiki.voip.ms/article/API_Overview)) on 2026-12-24; both
pages answered our own fetch with 403, so we have not read them. By the same
summary, [another gateway](https://github.com/buro06/voipms-sms-gateway) counts
SMS and MMS against one limit. The search found no statement of whether the 100
is for each number or the whole account, or of when the day starts. The list
does not say how a text was sent, so a count from it may be higher than
voip.ms's own.

## Numbers

`numbers({ user, key })` sells local US numbers from our own account
(@yaks/phone `Numbers`): `find` by area code, by state and city (`centersOf`
matches a city to voip.ms's rate centers, "BATTLE CRK" for Battle Creek), by
digits, or any, at voip.ms's price by the minute, each with its `place`;
`buy(number)` orders a DID and makes its first sub-account. `point` sets the
callback for texts. `login(number, seat, voice)` opens that owner's softphone
sign-in. The first owner inherits the original sub-account, and the DID rings
all enrolled owners through one ring group. `allow(number, voice)` removes
departed owners' sub-accounts and restricts outbound calls when the space's
budget is spent. Trashing routes the DID to a hang-up and restricts every
enrolled owner's sub-account the same way, so a restore brings back the
passwords their softphones hold. `release` cancels the DID. `cleanup` removes
its sub-accounts and ring group after the carrier confirms the return. voip.ms
sells no toll-free number here, so `verify` refuses.

```ts
import { centersOf, numbers } from '@yaks/voipms'
import { equal } from '@yaks/testing'

let said: Record<string, object> = {
  searchDIDsUSA: {
    dids: [{
      did: '2692015487',
      ratecenter: 'WATERVLIET',
      state: 'MI',
      perminute_setup: '0.40',
      perminute_monthly: '1.10',
      sms: 1,
    }],
  },
  getCDR: {
    cdr: [{
      uniqueid: 'c1',
      date: '2026-01-02 10:00:00',
      destination: '2692015487',
      seconds: '60',
      total: '0.01',
    }],
  },
}
let shop = numbers({
  user: 'u',
  key: 'k',
  fetch: (url) => {
    let method = new URL(String(url)).searchParams.get('method')!
    return Promise.resolve(
      Response.json({ status: 'success', ...said[method] }),
    )
  },
})
let [offer] = await shop.find({ area: '269' })
equal([offer.number, offer.upfront, offer.monthly, offer.place], [
  '+12692015487',
  0.4,
  1.1,
  'WATERVLIET, MI',
])
equal(await shop.calls!(offer.number, '2026-01-01T00:00:00.000Z'), [{
  id: 'c1',
  at: '2026-01-02T10:00:00.000Z',
  seconds: 60,
  cost: 0.01,
}])
await shop.release(offer.number)

// voip.ms names a rate center in at most ten capitals
equal(centersOf('Battle Creek', ['BATTLE CRK', 'GRANT']), ['BATTLE CRK'])
```

`numbers.buy` orders a DID, so trying it needs a real account and money.

## As a plugin

`@yaks/voipms/graph` lends its host the phone `voipms` (@yaks/phone/plugin
`Phone`), a texter which @yaks/phone selects with `sender: {"via": "voipms"}`.
The config passes this plugin the sender's options and credentials.
`@yaks/voipms/routes` is the callback door, `GET /voipms/<door.key>`, where a
number whose SMS URL callback points brings the texts that arrived
(@yaks/phone/plugin `routes`).

```json
[
  {
    "use": "@yaks/voipms",
    "with": {
      "user": { "secret": "VOIPMS_USER" },
      "key": { "secret": "VOIPMS_KEY" },
      "number": "+12695550100",
      "door": { "key": { "secret": "VOIPMS_DOOR" } }
    }
  },
  { "use": "@yaks/phone", "with": { "sender": { "via": "voipms" } } }
]
```

The phone it lends offers `numbers()` from the account the config names; a
config's `sells: ["local"]` says the host buys local numbers through it.

The phone's `own` (@yaks/phone `Own`) is how a person connects a voip.ms number
of their own: the connection fields their sign-in email and API password are
kept in (`username`, `password`), their `Account`, the callback's query and
`called`.

## Own numbers

`numbers()` is our own reseller account's client: it orders, cancels, routes and
makes sub-accounts, and only the config's own credentials open it.
`connected(options)` is a person's own account's client, the `own.account` a
host opens with their credentials: an `Account` (`lines`, `from`, `point`,
`media`, `send`, `sent`) whose requests ask for only the `methods` the
integration lists (@yaks/connections `voipms.json`: reading numbers, texts and
the pictures texted to them, and `setSMS`), and none when it lists none. It
holds no way to cancel, release or reroute a number, so a number a person
connected from their own account is never cancelled by yaks.app. Ending
yaks.app's use of it puts back its SMS URL callback and asks voip.ms nothing
else.

```ts
import { connected } from '@yaks/voipms'
import { equal } from '@yaks/testing'

let line = connected({ via: 'voipms', user: 'u', key: 'k', methods: [] })
equal(Object.keys(line).sort(), [
  'from',
  'lines',
  'media',
  'point',
  'send',
  'sent',
  'went',
])
```

## Exports

| export                | what it holds                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------ |
| `@yaks/voipms`        | `voipms`, `connected`, `numbers`, `called`, `centersOf`, `provider`, `TEXTING`, `VOIPMS`, `e164` |
| `@yaks/voipms/graph`  | `texters`, the phone it lends a host                                                             |
| `@yaks/voipms/routes` | `routes`, the callback door                                                                      |

## Limits

The package sends texts and pictures, sells local US numbers and makes softphone
sign-ins. It sells and verifies no toll-free number, and carries no call audio.
It stores nothing.

[voip.ms API](https://voip.ms/m/apidocs.php)
