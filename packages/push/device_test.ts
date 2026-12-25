import { system } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { EXPO, pushAll, RECEIPTS, receipts, Unpushed, vapidKey } from './mod.ts'
import { closing, said } from './notice.ts'
import { browser } from './testing.ts'

let vapid = { key: await vapidKey(), subject: 'mailto:hello@yaks.app' }
let phone = { token: 'ExponentPushToken[ana]' }
let notice = {
  title: 'Shep',
  body: 'The build is green.',
  tag: 'reply-1',
  url: 'https://yaks.app/jeff',
}
let heard: Request[] = []
// Expo answering each message with `ticket`, at HTTP `status`.
let expo = (ticket: object, status = 200) => (request: Request) => {
  heard.push(request)
  return Promise.resolve(
    request.url == EXPO
      ? Response.json({ data: ticket }, { status })
      : new Response(null, { status: 201 }),
  )
}
let ok = { status: 'ok', id: 't1' }

test('one push reaches browsers and phones, a phone through Expo as the notification it shows', async () => {
  let ana = await browser('https://push.example/send/ana')
  let spread = await pushAll(
    [ana.subscription, phone],
    said(notice, 3),
    vapid,
    expo(ok),
  )
  equal(spread.sent.length, 2)
  equal(spread.tickets, [{ token: phone.token, id: 't1' }])
  let sent = await heard.splice(0).find((r) => r.url == EXPO)!.json()
  equal(sent, {
    to: phone.token,
    title: 'Shep',
    body: 'The build is green.',
    badge: 3,
    sound: 'default',
    priority: 'high',
    collapseId: 'reply-1',
    tag: 'reply-1',
    data: { url: notice.url, tag: 'reply-1' },
  })
})

test('a phone told to close a notification is told the count alone, and nothing without one', async () => {
  await pushAll([phone], closing(['reply-1'], 0), vapid, expo(ok))
  equal(await heard.splice(0)[0].json(), { to: phone.token, badge: 0 })
  equal((await pushAll([phone], closing(['x']), vapid, expo(ok))).sent, [
    phone,
  ])
  equal(heard.splice(0), [])
})

test('a phone without the app is gone; other refusals keep why, and outages retry', async () => {
  let gone = await pushAll(
    [phone],
    said(notice),
    vapid,
    expo({
      status: 'error',
      message: 'not a registered push notification recipient',
      details: { error: 'DeviceNotRegistered' },
    }),
  )
  equal(gone.losses, [{ subscription: phone, status: 410 }])
  let { refused } = await pushAll(
    [phone],
    said(notice),
    vapid,
    expo({ status: 'error', details: { error: 'InvalidCredentials' } }),
  )
  equal((refused as Unpushed).status, 400)
  equal((refused as Unpushed).retry, undefined)
  let down = await pushAll([phone], said(notice), vapid, expo({}, 503))
  equal((down.refused as Unpushed).retry, { after: 1000 })
  heard.splice(0)
})

test('a receipt says what Apple or Google did with a message Expo took', async () => {
  let asked: unknown[] = []
  let expoReceipts = async (request: Request) => {
    equal(request.url, RECEIPTS)
    asked.push(await request.json())
    return Response.json({
      data: {
        ok: { status: 'ok' },
        dead: { status: 'error', details: { error: 'DeviceNotRegistered' } },
        bad: {
          status: 'error',
          message: 'no credentials',
          details: { error: 'InvalidCredentials' },
        },
      },
    })
  }
  let heard = await receipts(['ok', 'dead', 'bad', 'later'], expoReceipts)
  equal(asked, [{ ids: ['ok', 'dead', 'bad', 'later'] }])
  equal([heard.get('ok'), heard.get('dead'), heard.has('later')], [
    'ok',
    410,
    false,
  ])
  let bad = heard.get('bad') as Unpushed
  equal([bad.status, bad.message, bad.retry], [
    400,
    'The push service answered 400: InvalidCredentials: no credentials',
    undefined,
  ])
  let down = await receipts(
    ['ok'],
    () => Promise.resolve(new Response('', { status: 503 })),
  ).catch((e) => e as Unpushed)
  equal((down as Unpushed).retry, { after: 1000 })
})

test('a message goes once whatever Expo does, and a receipt read outlasts a hiccup', async () => {
  let watch = { clock: { ...system, pause: () => Promise.resolve() } }
  let asked = 0
  let answering = (...answers: (() => Response)[]) => {
    asked = 0
    return async () => await answers[Math.min(asked++, answers.length - 1)]()
  }
  let down = () => new Response('', { status: 503 })
  let limited = () => new Response('', { status: 429 })
  let dropped = () => {
    throw new TypeError('connection closed')
  }
  for (let failed of [down, limited, dropped]) {
    let { refused } = await pushAll(
      [phone],
      said(notice),
      vapid,
      answering(failed),
      watch,
    )
    equal([asked, refused instanceof Unpushed], [1, true])
  }
  let read = () => Response.json({ data: { t1: { status: 'ok' } } })
  for (let failed of [down, dropped]) {
    equal(
      (await receipts(['t1'], answering(failed, read), watch)).get('t1'),
      'ok',
    )
    equal(asked, 2)
  }
  await receipts(['t1'], answering(limited), watch).catch((e) => e)
  equal(asked, 1)
})

test('only a push known not to have been taken may be sent again', async () => {
  for (
    let [why, retry] of [
      ['client error (Connect): refused', { after: 1000 }],
      ['connection closed', undefined],
    ] as const
  ) {
    let { refused } = await pushAll(
      [phone],
      said(notice),
      vapid,
      () => Promise.reject(new TypeError(why)),
    )
    let { status, retry: got } = refused as Unpushed
    equal([status, got], [0, retry])
  }
})
