import { type Graph, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, match, ok, test } from '@yaks/testing'
import { activeSubscribers, vocab } from './list.ts'
import worker from './worker.ts'

let email = 'reader@example.org'
let ip = '203.0.113.4'
let signup = '/api/waitlist'
let request = (path: string, method = 'GET') =>
  new Request('https://printbound.test' + path, { method })
let submit = (
  body: BodyInit = JSON.stringify({ email }),
  headers: Record<string, string> = {},
) =>
  new Request('https://printbound.test' + signup, {
    method: 'POST',
    headers: body instanceof URLSearchParams
      ? headers
      : { 'content-type': 'application/json', ...headers },
    body,
  })

type Env = Parameters<typeof worker.fetch>[1]
type Send = (req: Request, options?: Partial<Env>) => Promise<Response>
let check = (
  name: string,
  act: (send: Send, db: Graph) => Promise<void>,
) => {
  let db = graph({ vocab, storage: ram(vocab) })
  let send: Send = (req, options) =>
    worker.fetch(req, { WAITLIST_DB: db, ...options })
  test(name, () => act(send, db))
}

check('a plain form and a JSON retry add one reader', async (send, db) => {
  let form = await send(
    submit(new URLSearchParams({ email: ' Reader@Example.org ' })),
  )
  match(form.headers.get('content-type'), /text\/html/)
  match(await form.text(), /on the list/i)
  equal(await (await send(submit())).json(), { ok: true, created: false })
  equal((await activeSubscribers(db)).map((s) => s.email), [email])
})

check('only a guide tick sends the signup email', async (send, db) => {
  let recipients: unknown[] = []
  let env: Env = {
    WAITLIST_DB: db,
    GUIDE_EMAIL_ENABLED: 'true',
    EMAIL: {
      send: ({ to }) => {
        recipients.push(to)
        return Promise.resolve({})
      },
    },
  }
  await send(submit(), env)
  equal(recipients, [])
  await worker.scheduled({ cron: '17 4 * * *' }, env)
  equal(recipients, [])
  await worker.scheduled({ cron: '* * * * *' }, env)
  equal(recipients, [email])
})

check(
  'bots see success without a signup',
  async (send, db) => {
    let bot = { email, hp: 'yes' }
    equal(await (await send(submit(JSON.stringify(bot)))).json(), { ok: true })
    match(
      await (await send(submit(new URLSearchParams(bot)))).text(),
      /on the list/i,
    )
    equal(await db.read('.signup'), [])
  },
)

check('invalid form fields get HTML feedback', async (send) => {
  let response = await send(submit(new URLSearchParams({ email: 'a@b' })))
  equal(response.status, 400)
  match(await response.text(), /valid email/i)
})

check('unknown paths and unsupported methods', async (send) => {
  equal((await send(request('/unknown'))).status, 404)
  equal((await send(request(signup))).status, 405)
  equal((await send(request('/unsubscribe', 'PUT'))).status, 405)
})

for (
  let [body, status, error] of [
    ['{', 400, 'bad_request'],
    [JSON.stringify({ email: 2 }), 400, 'invalid_email'],
    [
      JSON.stringify({ email: 'x'.repeat(250) + '@a.co' }),
      400,
      'invalid_email',
    ],
    [JSON.stringify({ email, utm: 'é'.repeat(1024) }), 413, 'too_large'],
  ] as const
) {
  check(`reject ${error} (${body.length} characters)`, async (send, db) => {
    let reply = await send(submit(new Blob([body]).stream()))
    equal(reply.status, status)
    equal(await reply.json(), { ok: false, error })
    equal(await db.read('.signup'), [])
  })
}

check('a full IP bucket blocks signup', async (send, db) => {
  let reply = await send(submit(undefined, { 'cf-connecting-ip': ip }), {
    WAITLIST_RATE_LIMITER: {
      limit: ({ key }) => Promise.resolve({ success: key !== ip }),
    },
  })
  equal(reply.status, 429)
  equal(await db.read('.signup'), [])
})

check(
  'bound campaign and agent fields, hash the IP',
  async (send, db) => {
    let body = JSON.stringify({ email, utm: ' a'.repeat(300) })
    let sent = await send(
      submit(body, {
        'cf-connecting-ip': ip,
        'user-agent': 'b'.repeat(300),
      }),
      { WAITLIST_IP_KEY: 'testing' },
    )
    equal(await sent.json(), { ok: true, created: true })
    match(await db.read('.signup&.triage'), [{
      signup: { utm: 'a '.repeat(256) },
      triage: {
        user_agent: 'b'.repeat(256),
        ip_hash:
          '4dceda508a820d9747c026f67d97755547f42b292a4e0ae57dc669fe4e8e2f80',
      },
    }])
  },
)

check(
  'without a key, discard the IP',
  async (send, db) => {
    let reply = await send(submit(undefined, { 'cf-connecting-ip': ip }))
    equal(reply.status, 200)
    equal(await db.read('.triage.ip_hash'), [])
    equal(JSON.stringify(await db.read('*')).includes(ip), false)
  },
)

for (let method of ['GET', 'POST']) {
  check(
    `${method} keeps unsubscribe tokens private`,
    async (send, db) => {
      await send(submit())
      let [{ unsubscribe_token }] = await activeSubscribers(db)
      let leave = (token: string) =>
        send(request('/unsubscribe?token=' + token, method))
      let unknown = await leave('0'.repeat(32))
      equal(unknown.status, 200)
      equal((await activeSubscribers(db)).length, 1)
      let reply = await leave(unsubscribe_token)
      equal(reply.status, 200)
      let body = await reply.text()
      equal(body, await unknown.text())
      if (method === 'GET') match(body, /off the list/i)
      else equal(body, '')
      equal(await activeSubscribers(db), [])
    },
  )
}

check(
  'an outage confirms nothing and reports no private data',
  async (send, db) => {
    await send(submit())
    let [{ unsubscribe_token }] = await activeSubscribers(db)
    let path = '/unsubscribe?token=' + unsubscribe_token
    let reports: unknown[] = []
    let down: Env = {
      WAITLIST_DB: {
        ...db,
        apply: () => {
          throw new Error(`failed for ${email} with ${unsubscribe_token}`)
        },
      },
      ERRORS: { send: (rows) => Promise.resolve(void reports.push(rows)) },
    }
    let browser = await send(request(path), down)
    equal(browser.status, 500)
    match(await browser.text(), /hello@printbound.net/)
    equal((await send(request(path, 'POST'), down)).status, 500)
    let retry = await send(
      submit(JSON.stringify({ email: 'next@example.org' })),
      down,
    )
    equal(retry.status, 500)
    equal(await retry.json(), { ok: false, error: 'server_error' })
    ok(reports.length)
    equal(JSON.stringify(reports).includes(email), false)
    equal(JSON.stringify(reports).includes(unsubscribe_token), false)
  },
)
