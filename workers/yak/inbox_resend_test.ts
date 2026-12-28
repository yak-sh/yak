// A letter Resend received, through the whole kernel: its signed
// `email.received` posted at `/mail/resend` (@yaks/mail/noticed), read in full
// on the box with the full-access key, and filed by the path
// a letter from Email Routing takes (mail-arrivals.ts `arrived`).
import { events } from '../../packages/operator/testing-events.ts'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { cleanup, clock, test, until } from '@yaks/testing'
import { MailPending } from '@yaks/host/senders'
import {
  acknowledgeCompletion,
  completionStream,
  path,
  ticket,
  type Work,
} from '@yaks/resend/box-wire'
import { retrieved } from '@yaks/resend/receive'
import { webhook } from '../../packages/resend/testing.ts'
import { client, connector, fresh, meta, seed, unique } from './probe.ts'
import { letters } from '../../packages/cloudflare-mail/testing.ts'
import { boxMail } from './mail-receipts.ts'

let secret = 'whsec_' + btoa('the inbox webhook key')
let bridge = 'the box bridge key'
let API = 'https://resend.test'

// Resend's receiving API, held here: each email by its id, its attachments
// at signed URLs that carry no key.
let held = new Map<string, Record<string, unknown>>()
let keys: string[] = []
let resend = (url: string, init: RequestInit = {}) => {
  if (url == `${API}/files/list.csv`) {
    return Promise.resolve(new Response('dish,who\nsoup,ana\n'))
  }
  keys.push(new Headers(init.headers).get('authorization') ?? '')
  let [, id, attachments] =
    /\/emails\/receiving\/([^/]+)(\/attachments)?$/.exec(url) ?? []
  let email = held.get(decodeURIComponent(id ?? ''))
  if (!email) return Promise.resolve(new Response(null, { status: 404 }))
  return Promise.resolve(Response.json(
    attachments
      ? {
        data: (email.attachments as { filename: string }[]).map((a) => ({
          download_url: `${API}/files/${a.filename}`,
          filename: a.filename,
          content_type: 'text/csv',
        })),
      }
      : email,
  ))
}

let k = await fresh({
  RESEND_WEBHOOK_SECRET: secret,
  RESEND_BOX_BRIDGE_SECRET: bridge,
  RESEND_API: API,
  MAIL_FETCH: (url: string, init: RequestInit) =>
    url.startsWith(API) ? resend(url, init) : fetch(url, init),
})
cleanup(() => k.stop())

// One letter Resend took in, and its webhook posted as Resend posts it.
let posted = async (email: Record<string, unknown>) => {
  let id = crypto.randomUUID()
  held.set(id, {
    message_id: `<${id}@books.example>`,
    headers: { from: 'Ana <ana@books.example>' },
    authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
    attachments: [],
    ...email,
  })
  let signed = await webhook(
    { type: 'email.received', data: { email_id: id } },
    secret,
  )
  let body = await signed.text()
  let post = () =>
    k.at(k.host, '/mail/resend', {
      method: 'POST',
      headers: Object.fromEntries(signed.headers),
      body,
    })
  let first = await post()
  let again = await post()
  let work = await k.at(k.host, path, {
    headers: { authorization: 'Bearer ' + await ticket(bridge, 'GET') },
  })
  let { jobs } = await work.json() as { jobs: Work[] }
  let job = jobs.find(({ job }) => job.op === 'receive' && job.email === id)
  assertEquals(!!job, true)
  let incoming = await retrieved({
    token: 'full-access',
    base: API,
    fetch: resend,
  }, id)
  let completion = JSON.stringify({ id: job!.id, result: { incoming } })
  let deliver = (body: string) =>
    k.at(k.host, path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + ticketForCompletion },
      body,
    })
  let ticketForCompletion = await ticket(bridge, 'POST', completion)
  assertEquals((await deliver(completion + ' ')).status, 401)
  assertEquals((await deliver(completion)).status, 200)
  assertEquals((await deliver(completion)).status, 200)
  return { first, again }
}

test('a letter Resend received files once in the app its address named, attachments and all', async () => {
  let jeff31 = unique('jeff31')
  {
    let them = await seed(k, [{ slug: jeff31, apps: ['recipes'] }])
    await connector(k, them.cookie).tool('app_set', {
      space: jeff31,
      app: 'recipes',
      access: 'private',
    })
    let { first, again } = await posted({
      from: 'ana@books.example',
      to: [`${jeff31}.recipes@yaks.app`],
      cc: ['friend@elsewhere.example'],
      subject: 'The list',
      text: 'It is attached.',
      attachments: [{ filename: 'list.csv' }],
    })
    assertEquals([first.status, again.status], [200, 200])
    assertEquals(new Set(keys), new Set(['Bearer full-access']))

    let recipes = client(k, `${jeff31}.yaks.app`, 'recipes', them.cookie)
    let [letter, ...more] = await recipes.get('.mail&?doc') as unknown as {
      entity: { eid: string }
      doc: { title: string; body: string }
      mail: { from: string; to: string; verified?: boolean }
    }[]
    assertEquals(more, [])
    assertEquals(letter.doc, { title: 'The list', body: 'It is attached.' })
    assertEquals(letter.mail.from, 'ana@books.example')
    assertEquals(letter.mail.to, `${jeff31}.recipes@yaks.app`)
    assertEquals(letter.mail.verified, true)
    let files = await until(async () => {
      let rows = await recipes.get('.attachment') as unknown as {
        entity: { eid: string }
        attachment: { name: string }
      }[]
      return rows.length ? rows : null
    }, { timeout: 15_000 })
    assertEquals(files!.map((f) => f.attachment.name), ['list.csv'])
    let links = await recipes.get(
      '.edge.from=' + letter.entity.eid,
    ) as unknown as { edge: { to: string } }[]
    assertEquals(links.map((l) => l.edge.to), [files![0].entity.eid])
    let [row] = await meta(k).query(
      `.entity.eid=${them.eids[jeff31]}&?meter`,
    )
    assertEquals((row?.meter as { emails?: number }).emails, 1)
  }
})

// A letter its domain vouches for is the guest helper's to answer (@yaks/operator/operator-letters
// `guestMail`); one nobody answers is told to the owner's Operator.
test('a space’s custom alias reaches the home inbox, and an unanswered letter is told to the Operator', async () => {
  let slug = unique('shared-mail')
  let app = 'front'
  let them = await seed(k, [{ slug, apps: [app] }])
  let agent = connector(k, them.cookie)
  await agent.tool('app_set', { space: slug, app, home: true })
  let host = `${slug}.example`
  let to = `hello@mail.${host}`
  await meta(k).apply([{
    hostname: { name: host, serves: them.eids[slug], stage: 'active' },
    mail_domain: { name: `mail.${host}`, via: 'resend' },
  }])
  await posted({
    from: 'ana@books.example',
    to: [to],
    subject: 'Question for the office',
    text: 'Is this the right address?',
    authentication: { spf: 'pass', dkim: 'pass', dmarc: 'fail' },
  })
  let [letter] = await client(k, `${slug}.yaks.app`, app, them.cookie)
    .get('.mail&?doc') as unknown as {
      mail: { to: string }
      doc: { body: string }
    }[]
  assertEquals(letter.mail?.to, to)
  assertEquals(letter.doc?.body, 'Is this the right address?')
  let { lines, updates } = await events(k, them.eids[slug], them.person)
  assertEquals([lines.length, updates.length], [1, 0])
  assertStringIncludes(lines[0], 'New inbox email')
  let [row] = await meta(k).query(`.entity.eid=${them.eids[slug]}&?meter`)
  assertEquals((row?.meter as { emails?: number }).emails, 1)
})

test('a letter Resend received for nobody here is answered with why, once its domain vouches for its sender', async () => {
  let nobody = unique('nobody')
  let { first } = await posted({
    from: 'bo@vouched.example',
    headers: { from: 'Bo <bo@vouched.example>' },
    to: [`${nobody}@yaks.app`],
    subject: 'Hello?',
    text: 'Anyone there?',
  })
  assertEquals(first.status, 200)
  let [told] = await until(() => {
    let said = letters(k, 'bo@vouched.example')
    return said.length ? said : null
  })
  assertEquals(told.subject, 'Not delivered: Hello?')
  assertStringIncludes(told.body, `${nobody}@yaks.app: no mailbox for`)

  // A From its domain does not vouch for is unproven: nobody is written to.
  await posted({
    from: 'cy@forged.example',
    headers: { from: 'cy@forged.example' },
    to: [`${nobody}@yaks.app`],
    authentication: { spf: 'fail', dkim: 'fail', dmarc: 'fail' },
  })
  assertEquals(letters(k, 'cy@forged.example'), [])
})

test('a slow Resend job read does not block other jobs on the signed poll', async () => {
  let name = 'mail.slow.example.org'
  let ready = 'mail.ready.example.org'
  let mail = boxMail(k.env)
  for (let domain of [name, ready]) {
    await assertRejects(() => mail.domains.setup(domain), MailPending)
  }
  let time = clock(Date.now())
  let get = k.env.BLOBS.get
  let was = k.env.CLOCK
  let reading = Promise.withResolvers<void>()
  let stalled = Promise.withResolvers<void>()
  k.env.CLOCK = time
  k.env.BLOBS.get = async (key, ...args) => {
    if (key.endsWith(`/jobs/setup/${name}`)) {
      reading.resolve()
      await stalled.promise
    }
    return await get.call(k.env.BLOBS, key, ...args)
  }
  try {
    let reply = k.at(k.host, path, {
      headers: { authorization: 'Bearer ' + await ticket(bridge, 'GET') },
    })
    await Promise.race([
      reading.promise,
      reply.then((res) => {
        throw new Error(`Expected a job read, got HTTP ${res.status}`)
      }),
    ])
    await time.advance(3_000)
    let response = await reply
    assertEquals(response.status, 200)
    assertEquals(response.headers.get('cache-control'), 'no-store')
    let { jobs } = await response.json() as { jobs: Work[] }
    assertEquals(jobs.map(({ id }) => id), [`setup/${ready}`])
  } finally {
    k.env.BLOBS.get = get
    k.env.CLOCK = was
    stalled.resolve()
    // Leave the shared Worker's queue as it was.
    for (let domain of [name, ready]) {
      await k.env.BLOBS.delete(`platform/resend-box/jobs/setup/${domain}`)
    }
  }
})

test('a signed poll returns 503 if it cannot list the Resend queue', async () => {
  let time = clock(Date.now())
  let list = k.env.BLOBS.list
  let was = k.env.CLOCK
  let listing = Promise.withResolvers<void>()
  let stalled = Promise.withResolvers<Awaited<ReturnType<typeof list>>>()
  k.env.CLOCK = time
  k.env.BLOBS.list = (opts) => {
    if (opts.prefix !== 'platform/resend-box/jobs/') {
      return list.call(k.env.BLOBS, opts)
    }
    listing.resolve()
    return stalled.promise
  }
  try {
    let reply = k.at(k.host, path, {
      headers: { authorization: 'Bearer ' + await ticket(bridge, 'GET') },
    })
    await Promise.race([
      listing.promise,
      reply.then((res) => {
        throw new Error(`Expected a queue listing, got HTTP ${res.status}`)
      }),
    ])
    await time.advance(3_000)
    let response = await reply
    assertEquals(response.status, 503)
    assertEquals(response.headers.get('cache-control'), 'no-store')
    assertEquals(response.headers.get('retry-after'), '1')
  } finally {
    k.env.BLOBS.list = list
    k.env.CLOCK = was
    stalled.resolve({ objects: [], truncated: false })
  }
})

test('a slow Resend domain write does not hold up the start of its completion reply', async () => {
  let time = clock(Date.now())
  let mail = boxMail(k.env)
  let name = 'mail.example.org'
  await assertRejects(() => mail.domains.setup(name), MailPending)
  let { jobs: [work] } = await mail.work()
  let records = [{ type: 'MX', name, value: 'in.example.org', arrived: true }]
  let completion = JSON.stringify({
    id: work.id,
    result: { domain: { name, records } },
  })
  let saved = Promise.withResolvers<void>()
  let writing = Promise.withResolvers<void>()
  let put = k.env.BLOBS.put
  let was = k.env.CLOCK
  k.env.CLOCK = time
  k.env.BLOBS.put = async (key, ...args) => {
    if (key.startsWith('platform/resend-box/domains/')) {
      writing.resolve()
      await saved.promise
    }
    return await put.call(k.env.BLOBS, key, ...args)
  }
  try {
    let reply = k.at(k.host, path, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + await ticket(bridge, 'POST', completion),
        [completionStream]: '1',
      },
      body: completion,
    })
    await Promise.race([
      writing.promise,
      reply.then((res) => {
        throw new Error(`Expected a domain write, got HTTP ${res.status}`)
      }),
    ])
    await time.advance(3_000)
    let response = await reply
    assertEquals(response.status, 200)
    let acknowledged = false
    let confirmation = acknowledgeCompletion(response).then(() => {
      acknowledged = true
    })
    await time.advance(59_625 - 3_000)
    assertEquals(acknowledged, false)
    assertEquals((await mail.work()).jobs, [work])
    saved.resolve()
    await confirmation
    assertEquals(await mail.domains.setup(name), { name, records })
    assertEquals((await mail.work()).jobs, [])
  } finally {
    saved.resolve()
    k.env.BLOBS.put = put
    k.env.CLOCK = was
  }
})
