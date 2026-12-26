# @yaks/push

Web Push and Expo push for a yak graph: what a browser or phone app hands a site
when a person allows its notifications, kept in the graph on that person, and a
message pushed to it. A browser's message is encrypted for that one browser (RFC
8291, `aes128gcm`) and signed with the site's VAPID key (RFC 8292).

## Terms

- A **push service** carries a message to a browser or phone. A browser names
  its own in its subscription; phone apps go through Expo's.
- A **subscription** (`Subscription`) is one browser that allowed notifications:
  the push service's `endpoint` for it and the keys a message is encrypted with,
  as its `PushSubscription.toJSON()` gives them.
- A **device** (`Device`) is one phone app that allowed notifications, named by
  its Expo push token.
- A **target** (`Target`) is a subscription or a device: whatever a push can be
  sent to.
- The **VAPID key** is the site's private key, a JWK. Its public half is what a
  page subscribes with.
- A **push** is one message sent to one target. Its **payload** is the string it
  carries.
- A **notice** (`Notice`) is what one notification shows: title, body, tag,
  where pressing it opens, icons and buttons. A **tag** names what a notice is
  about, so a newer one can replace it.
- A subscription or device is **gone** when its push service says it no longer
  exists, and the site drops it.

## Sending a push

`vapidKey()` mints the site's VAPID key, which the site keeps secret.
`publicKey(key)` is the `applicationServerKey` a page subscribes with.
`push(subscription, payload, vapid, send?, watch?)` encrypts `payload` (at most
`MOST` bytes), signs a VAPID token for the endpoint's origin, good for twelve
hours, and posts it once through `send` (`fetch` by default).
`watch{observe, clock}` hears how the push service fared
([@yaks/outside](../outside/README.md)).

This example uses [`@yaks/push/testing`](#testing) for a browser with keys of
its own, and reads back what the push service was handed:

```ts
import { equal } from '@yaks/testing'
import { publicKey, push, vapidKey } from '@yaks/push'
import { browser } from '@yaks/push/testing'

let vapid = { key: await vapidKey(), subject: 'mailto:hello@example.com' }
let ana = await browser('https://push.example/ana')

let sent: Request[] = []
let answer = await push(ana.subscription, 'Print ready', vapid, (request) => {
  sent.push(request)
  return Promise.resolve(new Response(null, { status: 201 }))
})

equal(answer, 'sent')
let got = await ana.opened(sent[0])
equal(got.payload, 'Print ready')
equal(got.claims.aud, 'https://push.example')
equal(got.key, publicKey(vapid.key))
```

`push` answers `sent` once the push service took the message and `gone` when it
answered 404 or 410. Any other answer throws `Unpushed` with its `status`, 0
where none came. Timeouts (408), rate limits (429), outages (5xx) and a
connection never made also carry `retry{after}` in milliseconds, from
`Retry-After` or one second by default. A host can retry then, or fall back to
another channel, without dropping the subscription. A request that ended with no
answer carries no `retry`, since it may have been taken. A repeat under the same
tag replaces the notification already shown.

```ts
import { equal } from '@yaks/testing'
import { push, Unpushed, vapidKey } from '@yaks/push'
import { browser } from '@yaks/push/testing'

let vapid = { key: await vapidKey(), subject: 'mailto:hello@example.com' }
let { subscription } = await browser('https://push.example/ana')
let answering = (status: number, headers?: HeadersInit) => () =>
  Promise.resolve(new Response(null, { status, headers }))

equal(await push(subscription, 'hi', vapid, answering(410)), 'gone')

let busy = answering(429, { 'retry-after': '30' })
let refused = await push(subscription, 'hi', vapid, busy).catch((e) => e)
equal(refused instanceof Unpushed, true)
equal([refused.status, refused.retry], [429, { after: 30_000 }])
```

`pushRequest(subscription, payload, vapid)` builds the same request without
sending it. `isSubscription(value)` says whether a value a page posted is a
subscription a message can go to.

## Several targets

`pushAll(targets, payload, vapid, send?)` pushes to several targets at once,
taking one payload or a function that chooses one for each target. It answers
which took it (`sent`), which are `gone`, the status of each of those
(`losses`), and the first other refusal (`refused`), which a host retries or
falls back from when no target took the message.

```ts
import { equal } from '@yaks/testing'
import { pushAll, vapidKey } from '@yaks/push'
import { browser } from '@yaks/push/testing'

let vapid = { key: await vapidKey(), subject: 'mailto:hello@example.com' }
let laptop = (await browser('https://push.example/laptop')).subscription
let old = (await browser('https://push.example/old')).subscription

let spread = await pushAll(
  [laptop, old],
  (target) => 'endpoint' in target ? target.endpoint : 'phone',
  vapid,
  (request) =>
    Promise.resolve(
      new Response(null, {
        status: request.url.endsWith('/old') ? 410 : 201,
      }),
    ),
)

equal(spread.sent, [laptop])
equal(spread.gone, [old])
equal(spread.losses, [{ subscription: old, status: 410 }])
```

## Phones

A device, `{ token }`, goes wherever a subscription goes: `pushAll` takes both,
and sends a device's message through Expo's push service (`EXPO`), which carries
it to Apple's or Google's. The payload is the browser's
([Notifications](#notifications)), read by `nativeOf` as the one notification a
phone shows: its title, body, the icon's count, and `data{url, tag}`, where
pressing it opens. A phone cannot take a notification away from afar, so a
closing or a quiet refresh reaches it as the count alone.

Expo answering `DeviceNotRegistered` means the device is `gone` (410). Any other
refusal throws `Unpushed`, with `retry` for a rate limit or an outage.
`isDevice(value)` says whether a value an app posted is a token a message can go
to.

Expo taking a message is not Apple or Google taking it: their refusal comes only
in Expo's **receipt** for the message. `pushAll` answers the **tickets**
(`{token, id}`) of the messages Expo took, and `receipts(ids, send?, watch?)`
reads their receipts from Expo (`RECEIPTS`): `ok`, 410 for a phone that no
longer has the token, or an `Unpushed` refusal. A ticket with no receipt yet is
absent from the answer; Expo keeps a receipt for a day.

```ts
import { equal } from '@yaks/testing'
import { pushAll, receipts, vapidKey } from '@yaks/push'
import { said } from '@yaks/push/notice'

let vapid = { key: await vapidKey(), subject: 'mailto:hello@example.com' }
let phone = { token: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]' }
let payload = said({ title: 'Elihu replied', body: 'Yes', tag: 't1' }, 1)

let spread = await pushAll(
  [phone],
  payload,
  vapid,
  () => Promise.resolve(Response.json({ data: { status: 'ok', id: 'r1' } })),
)
equal(spread.tickets, [{ token: phone.token, id: 'r1' }])

let heard = await receipts(
  ['r1'],
  () => Promise.resolve(Response.json({ data: { r1: { status: 'ok' } } })),
)
equal(heard.get('r1'), 'ok')
```

## Keeping what came of it

`@yaks/push/delivery` pushes to one person's targets and keeps the outcome in
the host's store. `pushed(host, targets, payload, { person, sender, every })`
answers whether any took it. It replaces each lost target with its `push_loss`
in one write with the rows of the host's `notice(loss)`, and keeps each ticket
as a `push_ticket`. It throws a refusal when none took the message, or when any
refused with `every`. `receipted(host, ticket, now?)` is the work of the
`push_receipts` effect: it reads the receipt, records a lost phone, and answers
how long to wait when there is no receipt yet (`RECEIPT` at first).

## Notifications

`@yaks/push/notice` draws a notification as a view of a row. A host's renderer
returns a small tree, the way a page's renderer returns elements: one
`Notification` with its `title`, its `tag`, where pressing it opens (`url`), its
`icon` and its `badge` (the small monochrome icon Android shows), holding its
body and an `Action` for each button. A button posts its `form` to `post` from
the service worker. `noticeOf(tree)` reads the tree into a notice: function
components are called, elements become their text, and a link is its label.

```ts
import { equal } from '@yaks/testing'
import { createElement as h } from 'react'
import { noticeOf, Notification, said } from '@yaks/push/notice'

let notice = noticeOf(
  h(
    Notification,
    { title: 'Elihu replied', tag: 'row-eid', url: '/ana' },
    'Yes.',
  ),
)
equal(notice, {
  title: 'Elihu replied',
  tag: 'row-eid',
  url: '/ana',
  body: 'Yes.',
})
equal(JSON.parse(said(notice!, 2)).count, 2)
```

The other functions make payloads and read them:

- `said(notice, count?, check?)` is the payload that shows a notice, its title
  and body cut to what a notification shows and a push carries. `count` is what
  the installed app's icon shows.
- `closing(tags, count?)` takes away the notifications tagged `tags` once what
  they were about was read or answered.
- `quietly(endpoint)` says whether a browser may be sent a push that shows
  nothing, such as a closing: Safari takes back the subscription of a site whose
  push shows nothing.
- `declared(notice, count?, check?)` is a declarative push, which Safari can
  show even if the service worker fails. Older Safari reads it as JSON.
- `refreshed(notice, handled, empty, count?, check?)` is a declarative push sent
  to Safari instead of a closing: `handled` is the tag that was handled, and
  `empty` says nothing else waits.
- `opens(pushed)` reads the page a payload's notification opens, for a worker
  that keeps that page as the push arrives (@yaks/web/worker).

```ts
import { equal } from '@yaks/testing'
import { closing, declared, opens, quietly, refreshed } from '@yaks/push/notice'

let notice = { title: 'Elihu replied', body: 'Yes', tag: 't1', url: '/ana' }
equal(JSON.parse(closing(['t1'], 0)), { close: ['t1'], count: 0 })
equal(quietly('https://web.push.apple.com/QK3'), false)
equal(JSON.parse(declared(notice)).notification.navigate, '/ana')
equal(opens(JSON.parse(refreshed(notice, 't0', false))), '/ana')
```

## In the browser

`@yaks/push/browser` is the page's half, and `@yaks/push/worker` (`worker.js`)
is the service worker a host serves at its root.

`subscribe(key, { worker, waiting, replace })` asks the browser's permission,
registers the service worker (`/push.js` by default) and subscribes with the
site's public key. Call it from a press: a browser asks only then. While the
browser's push service refuses, it tries again (`persist`), calling `waiting`
once; a failure the person can act on throws `Unallowed`, whose message says
what to do. `device()` reads this browser's state and subscription without
prompting, and `pushHelp(state)` is the help text for a state that cannot
subscribe. `badge(count)` sets the installed app's icon. `tidy(handled)` asks
`handled` which tags of the notifications shown here were handled and closes
those.

```ts ignore
// Runs in a page: it needs the browser's push and service worker APIs.
import { badge, subscribe, subscriptionJSON, tidy } from '@yaks/push/browser'

button.onclick = async () => {
  let subscription = await subscribe(siteKey)
  await fetch('/subscriptions', {
    method: 'POST',
    body: JSON.stringify(subscriptionJSON(subscription)),
  })
}
badge(2)
await tidy((tags) => fetch(`/handled?tags=${tags}`).then((r) => r.json()))
```

The service worker shows a pushed notification and sets the icon's count, takes
away the notifications a closing names, opens a notification's `url` in a window
of the site already open when there is one, and posts a pressed button's form,
opening the notification instead when that fails.

In Safari, a refreshed push closes the handled notification and quietly re-shows
one waiting notification with the same tag and content; when nothing waits, it
closes the old notifications and shows one dismissal count. A `check` URL passed
to `said` lets the worker remove older handled notifications as a new one
arrives. The worker closes the old copy itself when re-showing a notification
([WebKit issue 258922](https://bugs.webkit.org/show_bug.cgi?id=258922)).

## Stored data

`@yaks/push/vocab` declares these [components](../graph/README.md#data-model):

- `push_subscription{person, endpoint, p256dh, auth, declarative}` is a
  subscription for `person`. Its eid is derived from `endpoint`
  (`subscriptionEid`), so a browser subscribing again is the same row.
  `declarative` says the browser shows a declarative push itself. Deleting the
  person deletes it.
- `push_device{person, token, app}` is a device for `person`, with which app and
  version registered it. Its eid is derived from `token` (`deviceEid`), so the
  app saying it again on its next launch is the same row.
- `push_loss{person, at, status}` replaces a subscription or device on its row
  when it is gone, keeping the time and response status without the endpoint,
  keys or token.
- `push_ticket{person, sender, token, id, at}` is a ticket kept until its
  receipt is read: whose phone, and who sent the message (named when the person
  is told the phone stopped). Its creation owes the `push_receipts`
  [effect](../effects/README.md), which a host handles with `receipted`
  ([Keeping what came of it](#keeping-what-came-of-it)).

`targetEid(target)` is the eid of the row either kind of target is kept on:

```ts
import { equal } from '@yaks/testing'
import { deviceEid, subscriptionEid, targetEid } from '@yaks/push'

let token = 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]'
equal(targetEid({ token }), deviceEid(token))
let endpoint = 'https://push.example/ana'
equal(
  targetEid({ endpoint, keys: { p256dh: '', auth: '' } }),
  subscriptionEid(endpoint),
)
```

## On a page

`PushDevice` of `@yaks/push/ui` is this browser's line on a card of alerts:
whether it shows notifications, and the button that turns them on. It is drawn
hidden, since only the browser knows; the page's script fills
`[data-push-status]` and `[data-push-connect]` from `device()` and shows it.
`AlertsCard` of [@yaks/notify](../notify) holds it.

## Testing

`browser(endpoint)` of `@yaks/push/testing` is a browser with keys of its own:
its `subscription` is what a page would post, and `opened(request)` checks the
VAPID token's signature and decrypts what a push service was handed, answering
the payload and the token's claims. [Sending a push](#sending-a-push) uses it.

## Limits

The package sends one push and keeps how it went. It does not decide who is told
what, keep a queue, retry, or serve the routes a page posts its subscription to:
a host does. Sending and encryption use only Web Crypto and `fetch`, so they run
in Deno, Node, browsers and Workers.
