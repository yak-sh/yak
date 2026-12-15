# @yaks/voipms

`voipms({ user, key, number?, api?, fetch? })` sends SMS or MMS from a voip.ms
account. `user` is the sign-in email and `key` its API password. `lines()` lists
account numbers, each with whether it texts, its description on the account
(`label`) and its SMS URL callback; `point(number, url?)` updates the SMS
callback, or turns it off without a `url`, while preserving the account's other
forwarding settings. `called(query, account)` translates the callback to an
`Arrival` after the host authenticates its URL. The callback names no pictures
(its variables are `{ID}`, `{FROM}`, `{TO}`, `{MESSAGE}` and `{TIMESTAMP}`), so
the account holding the number is asked for them by the text's `{ID}`:
`media(id)`, voip.ms's `getMediaMMS`, which answers `invalid_mms` for a text
without any. Every callback a number was ever pointed with carries the `{ID}`,
so no number needs pointing again. The pictures come without a type; the file
says it when it is fetched.

A text goes at most once. voip.ms often takes a text and answers after the
call's 15 seconds are up. The text is then never handed over again: whether it
went is what voip.ms lists as sent from that number to that person since the
send began (`getSMS`, or `getMMS` for a long one, in UTC), asked at once. A text
it lists is delivered with its id; one it does not list yet fails as `Unsure`
(@yaks/host/senders), and `went(text, since)` asks the same list later, as
@yaks/phone does every minute for an hour while voip.ms lags.

[voip.ms API](https://voip.ms/m/apidocs.php)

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

The `provider` export plugs into [@yaks/phone](../phone/README.md). Credentials
and `fetch` are supplied by the host. Nothing reads the environment.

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

## Two clients

`numbers()` is our own reseller account's client: it orders, cancels, routes and
makes sub-accounts, and only the config's own credentials open it.
`connected(options)` is a person's own account's client, the `own.account` a
host opens with their credentials: an `Account` (`lines`, `from`, `point`,
`media`, `send`) whose requests ask for only the `methods` the integration lists
(@yaks/connections `voipms.json`: reading numbers, texts and the pictures texted
to them, and `setSMS`), and none when it lists none. It holds no way to cancel,
release or reroute a number, so a number a person connected from their own
account is never cancelled by yaks.app. Ending yaks.app's use of it puts back
its SMS URL callback and asks voip.ms nothing else.
