# @yaks/rtc

Voice between pages over
[Cloudflare Realtime](https://developers.cloudflare.com/realtime/): a page joins
a call, publishes its microphone and hears the tracks it asks for, and a host
answers the door that keeps the secret, the sessions and the meter. The bytes go
through Realtime's SFU and never touch the graph.

## Terms

- A **call** (`Call`) is one page's connection to Realtime, on behalf of one
  [entity](../graph/README.md#data-model).
- A **track** is one audio stream a call sends or receives. A **voice** is the
  track that carries what a page says.
- A **session** is the call as Realtime knows it, under a session id.
- The **door** is the HTTP handler a page reaches Realtime through, on its own
  app. The **host** is the program that serves the door and holds the account's
  secret.
- A **lease** is how long a session stays open past its last renewal.
- The **meter** (`Meter`) is the host's allowance: it refuses when it is used
  up, and holds dollars before a lease spends them.

What a page says is named on the entity it speaks as, in the relayed `rtc`
component, so a listener finds a voice where it finds everything else about that
entity. There are no rooms: a page hears the voices it asks for, and a voice
goes quiet for everyone when its tab closes, because the relay clears `rtc` with
the connection that wrote it ([@yaks/sync](../sync/README.md)).

## A page

This needs a browser with a microphone, WebRTC and Web Audio, so it is not run
here:

```ts ignore
import { join, microphone } from '@yaks/rtc'

let call = await join({ entity: hero, write: (b) => client.mutate(b) })
let voice = await call.publish(await microphone())
call.mute(true)

// a peer wearing rtc{session, tracks: ['voice']}
let heard = await call.hear(peer.rtc.session, 'voice')
audio.createMediaStreamSource(heard!.stream).connect(panner)
await heard!.stop()
await voice.stop()
await call.leave()
```

- `join({entity, write, door?, change?})` opens a session through the app's door
  (`./api/rtc/` beside the page) and wears `rtc` on the entity: its session, the
  tracks it publishes, and whether it is muted or talking. `change` hears the
  call's state: `live`, `limit` (the space's allowance is used up, and voices go
  quiet until it lifts), `refused`, `lost` while it reconnects, `left`.
- `publish(track, name = 'voice')` sends a track, capped at 32 kbit/s, and names
  it in `rtc.tracks`. `talking` follows the microphone's level, read off the
  sender's own statistics.
- `hear(session, track)` subscribes to another session's track and returns its
  stream, or null for a track that is gone. The stream already plays through a
  muted `<audio>`: Chrome plays a remote track that feeds only Web Audio as
  silence.
- The call renews its lease about every 30 seconds and re-writes `rtc` with it.
  A failed connection, or a lease the door no longer holds, is a new session: it
  publishes again, and every `Heard` it had goes `live: false`, for the page to
  ask again.

A voice counts as talking once its level reaches 0.04, and stays so until it
drops under 0.01:

```ts
import { voiced } from '@yaks/rtc'
import { equal } from '@yaks/testing'

equal([voiced(0.2, false), voiced(0.03, false), voiced(0.03, true)], [
  true,
  false,
  true,
])
```

Chrome's echo canceller does not hear what Web Audio plays, so a voice played
through a `PannerNode` to the speakers reaches the microphone and returns to its
speaker. `loopback(ctx)` is the way round it: a Web Audio mix connected into
`loop.into` plays through a local peer connection into an `<audio>`, which is
cancelled, and stays stereo. Move the mix over once `loop.ready` resolves, only
while a microphone is open (it adds some 40 ms), and `loop.stop()` it after:

```ts ignore
import { loopback } from '@yaks/rtc'

let loop = loopback(ctx)
await loop.ready
mix.disconnect(ctx.destination)
mix.connect(loop.into)
```

## A host

`@yaks/rtc/door` answers Realtime's own paths and bodies for one app
(`sessions/new`, `sessions/<id>/tracks/new`, `renegotiate`, `tracks/close`,
`tracks/update`, `datachannels/new`, `datachannels/close`, and a `GET` of a
session), so Cloudflare's pages apply word for word, plus `ice` (TURN's ICE
servers) and `sessions/<id>/renew`. The host hands `answer` each call with
everything it knows about the caller's world:

Each call carries the request, its path within the door, the app's `store`
(`read(query)`, `write(bundles)`), the `meter` (`refused()` answers a sentence
or null, `reserve(dollars)` answers `{settle(cost)}` or a sentence), the
`realtime` account and the `rates` in dollars a second received. Here Realtime
is a fixture and the store is in memory:

```ts
import {
  answer,
  KEY,
  lapse,
  type Meter,
  rate,
  type Realtime,
  type Store,
} from '@yaks/rtc/door'
import { rtcDoc } from '@yaks/rtc/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([wakeDoc, rtcDoc])
let g = graph({ vocab, storage: ram(vocab) })
let store: Store = {
  read: async (query) => await g.read(query),
  // the host writes as itself: `sfu` is no client's to write
  write: async (bundles) => await g.apply(bundles, { trusted: true }),
}
let meter: Meter = {
  refused: () => Promise.resolve(null),
  reserve: () => Promise.resolve({ settle: () => Promise.resolve() }),
}
let realtime: Realtime = {
  app: 'app1',
  token: 'secret',
  fetch: (url) =>
    Promise.resolve(
      String(url).endsWith('/sessions/new')
        ? Response.json({ sessionId: 's1' }, { status: 201 })
        : Response.json({ tracks: [] }),
    ),
}
let call = (path: string, key = '') =>
  answer({
    req: new Request(`https://a.test/api/rtc${path}`, {
      method: 'POST',
      headers: key ? { [KEY]: key } : {},
    }),
    path,
    store,
    meter,
    realtime,
    rates: { track: 0.001, channel: 0 },
  })

let opened = await call('/sessions/new')
equal(opened.status, 201)
let { sessionId, key } = await opened.json()
equal(sessionId, 's1')
equal((await call('/sessions/s1/renew', key)).status, 200)
equal((await call('/sessions/s1/renew', 'not the key')).status, 403)
equal((await call('/sessions/s9/renew', key)).status, 404)

// what a session receives costs a second
let receiving = { tracks: [{ location: 'remote', status: 'active' }] }
equal(rate(receiving, { track: 0.001, channel: 0 }), 0.001)

// a lapsed lease: its tracks are closed at Realtime and its row dropped
let [row] = await g.read('.sfu')
await lapse(realtime, store, row)
equal(await g.read('.sfu'), [])
```

- Every session the door opens is an `sfu{session, key}` row in the store, with
  a `wake` when its lease ends a minute out. A session a call names, the
  caller's own or one it subscribes to, must be one of them, so one app never
  reaches another's sessions.
- A change to a session carries the key `sessions/new` handed back
  (`x-yak-rtc-key`); the row keeps its SHA-256. The session id is no proof:
  `rtc` relays it to every listener.
- The allowance is asked before a session opens. A subscription reserves its
  remote tracks' and channels' rates over the remaining lease before reaching
  Realtime. A renewal reserves the active subscriptions' rates over the lease
  extension before granting it. The host reserves and settles these dollars
  atomically against the same balance its other consumers use; a refused
  subscription releases its reservation. Concurrent renewals charge each
  extension once.
- Voice dollars are an egress estimate. Realtime reports no bytes per session
  and does not enforce the host's lease; its wake closes the tracks later. These
  reservations bound the shared dollar ledger, rather than guaranteeing a
  maximum provider egress invoice. Model providers have separate request limits
  and priced maximums for their strict next-call caps.
- When a lease lapses, its wake fires, and `rtc_lapse` closes the session's open
  tracks at Realtime and drops the row. The host composes `@yaks/rtc/effects`
  with `with: {realtime: {app, token}}`, using the same account as the door. In
  a JSON config, `token` is a secret reference such as
  `{"secret": "REALTIME_TOKEN"}`. Provider failures leave the row for the effect
  pool to retry and report.
- A refusal is `{error: {code, message}}`: `limit` (429), `not_found` (404),
  `not_yours` (403), `unavailable` (502, reported through `report`).

## The components

`@yaks/rtc/vocab` declares `rtc` (relayed, gone with its connection, sent at
most every 200 ms) and `sfu` (`wire: false`: only the door writes it). It also
declares `rtc_lapse`, triggered by `fired` while the store has an `sfu`.

## Exports

| export              | what it holds                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| `@yaks/rtc`         | `join`, `microphone`, `loopback`, `voiced`, `Refused`, `VOICE`, `BITRATE`, `RENEW`, the call's types |
| `@yaks/rtc/door`    | `answer`, `lapse`, `rate`, `remotes`, `refusal`, `hashed`, `API`, `LEASE`, `KEY`                     |
| `@yaks/rtc/effects` | `effects`, the handler behind `rtc_lapse`                                                            |
| `@yaks/rtc/vocab`   | `rtcDoc`, `docs`                                                                                     |

## Limits

The package carries audio tracks and data channels, not video rooms or
recording. It has no room membership or permissions beyond the sessions its
store holds, serves no route itself, and meters an estimate rather than
Cloudflare's bill.
