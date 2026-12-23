import { equal, test, tick, until } from '@yaks/testing'
import {
  cloudflare,
  endpoint,
  fresh,
  kernel,
  letters,
  mailed,
  signIn,
} from './probe.ts'

test('mailed returns the new delivery rather than a spent code', async () => {
  let log = crypto.randomUUID()
  let cf = cloudflare(log)
  let k = { log }
  let to = 'probe@example.test'
  let sent = (code: string) => cf.binding.send({ to, subject: `Code ${code}` })
  try {
    await sent('111111')
    let received = letters(k, to).length
    await sent('222222')
    equal(await mailed(k, to, received), '222222')
  } finally {
    await cf.stop()
  }
})

test('a delivered letter does not wait for an unrelated shared-kernel alarm', async () => {
  let log = crypto.randomUUID()
  let cf = cloudflare(log)
  let to = 'delivery@example.test'
  try {
    await cf.binding.send({ to, subject: 'Code 654321' })
    let k = {
      log,
      deliveries: () => Promise.reject(new Error('unrelated delivery failed')),
    }
    equal(await mailed(k, to), '654321')
  } finally {
    await cf.stop()
  }
})

test('a delivery observer waits for this request without waiting for platform alarms', async () => {
  let log = crypto.randomUUID()
  let cf = cloudflare(log)
  let to = 'invite@example.test'
  let seen = 0
  let release = Promise.withResolvers<void>()
  try {
    let k = {
      log,
      settled: () => new Promise<void>(() => {}),
      deliveries: async () => {
        seen++
        await cf.binding.send({ to, subject: 'Code 777777' })
        await release.promise
      },
    }
    equal(await mailed(k, to), '777777')
    equal(seen, 1)
  } finally {
    release.resolve()
    await cf.stop()
  }
})

test('a sign-in waits for its own settlement while other deliveries are pending', async () => {
  let k = await kernel()
  let other = Promise.withResolvers<void>()
  let person: Awaited<ReturnType<typeof signIn>> | undefined
  let signed = signIn({ ...k, deliveries: () => other.promise })
    .then((who) => person = who)
  try {
    let who = await until(() => person, { label: 'sign-in to settle' })
    equal((await k.dir.own(who.person))?.slug, who.name)
  } finally {
    other.resolve()
    await signed
  }
})

test('an in-process endpoint receives request headers and binary bodies', async () => {
  let wire = endpoint(async (req) =>
    Response.json({
      cookie: req.headers.get('cookie'),
      body: [...new Uint8Array(await req.arrayBuffer())],
    })
  )
  try {
    let response = await fetch(wire.url, {
      method: 'POST',
      headers: { cookie: 'yak_session=probe' },
      body: new Uint8Array([255, 0, 13, 10]),
    })
    equal(await response.json(), {
      cookie: 'yak_session=probe',
      body: [255, 0, 13, 10],
    })
  } finally {
    await wire.stop()
  }
})

test('a kernel closes only once the work a request left behind has ended', async () => {
  let asked = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  let network = endpoint(async () => {
    asked.resolve()
    await release.promise
    return new Response(null)
  })
  let k = await fresh({ META_API: network.url })
  let closed = false
  let closing: Promise<void> | undefined
  try {
    // An ad's click is told to its network after the page has answered.
    let page = await k.at(k.host, '/?fbclid=Ab1', {
      headers: {
        'user-agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      },
    })
    equal(page.status, 200)
    await page.body?.cancel()
    await asked.promise
    closing = k.stop().then(() => void (closed = true))
    for (let i = 0; i < 20; i++) await tick()
    equal(closed, false)
  } finally {
    release.resolve()
    await closing
    await network.stop()
  }
  equal(closed, true)
})
