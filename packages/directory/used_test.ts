import { clock, equal, test, until } from '@yaks/testing'
import { derivedEid, graph, signed } from '@yaks/graph'
import type { Children } from '@yaks/host/children'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { IDEMPOTENCY } from '@yaks/durable-object/door'
import { backoff } from '@yaks/durable-object/resets'
import { within } from '@yaks/workerd/defects'
import { useDoc } from './directory-vocab.ts'
import {
  recordUse,
  REST,
  scheduleBy,
  scheduleUse,
  taking,
  TRANSLATED,
  USED,
  useUntil,
  using,
} from './used.ts'

let PERSON = derivedEid('fixture:person')
let ADMIN = derivedEid('fixture:admin')
let BROWSER = derivedEid('fixture:browser')

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    doc: { component: true, properties: { title: { type: 'string' } } },
    used: useDoc.$defs!.used,
  },
})

let observed = (() => {
  let allowed = true
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [using(() => allowed)],
  })
  let patch = (title: string) => [{ entity: { eid: 'app' }, doc: { title } }]
  let use = () =>
    (g.read('.entity.eid=app') as { used?: { at: string } }[])[0].used
  let found: unknown[] = []
  let remember = () => found.push(use())
  g.apply(patch('installed'))
  remember()
  g.apply(signed(patch('person changed'), { by: PERSON }), {
    now: '2026-10-01T12:00:00.000Z',
  })
  remember()
  g.apply(patch('platform touched'), { now: '2026-10-11T21:00:00.000Z' })
  remember()
  allowed = false
  g.apply(signed(patch('administrative repair'), { by: ADMIN }), {
    now: '2026-10-12T12:00:00.000Z',
  })
  remember()
  allowed = true
  g.apply(signed(patch('guest changed'), { via: BROWSER }), {
    now: '2026-10-13T12:00:00.000Z',
  })
  remember()
  return found
})()

test('directory use survives platform writes and excludes administrative work', () => {
  equal(observed, [
    undefined,
    { at: '2026-10-01T12:00:00.000Z' },
    { at: '2026-10-01T12:00:00.000Z' },
    { at: '2026-10-01T12:00:00.000Z' },
    { at: '2026-10-13T12:00:00.000Z' },
  ])
})

let delivery = await (async () => {
  let entered: () => void = () => {}
  let reporting = new Promise<void>((resolve) => entered = resolve)
  let release: () => void = () => {}
  let stalled = new Promise<void>((resolve) => release = resolve)
  let retained: Promise<void>[] = []
  let env = {
    STORE: {
      child: () => ({
        fetch: () =>
          Promise.resolve(new Response('unavailable', { status: 503 })),
      }),
    },
    ERRORS: {
      send: () => {
        entered()
        return stalled
      },
    },
  }
  let served: string | undefined
  let request = within(
    env,
    {},
    async () => {
      scheduleUse(env, 'background-report-proof')
      await reporting
      return 'served'
    },
    undefined,
    {
      retain: (work) => {
        retained.push(work)
      },
    },
  ).then((answer) => {
    served = answer
  })
  await until(() => served != null, {
    label: 'response ignores stalled defect delivery',
  })
  release()
  await request
  await Promise.all(retained)
  return served
})()

test('background receipt defect delivery does not delay the response', () => {
  equal(delivery, 'served')
})

test('a person who calls or visits is active too; an administrator is not', async () => {
  let eids: string[] = []
  let env = {
    STORE: {
      child: () => ({
        fetch: async (r: Request) => {
          eids.push((await r.json()).eid)
          return Response.json({ at: '2999-01-01T00:00:00.000Z' })
        },
      }),
    },
  }
  let work: Promise<void>[] = []
  let retain = (w: Promise<void>) => work.push(w)
  scheduleBy(env, { person: 'p1' }, 'a1', retain)
  scheduleBy(env, { person: 'root', administrative: true }, 'a2', retain)
  await Promise.all(work)
  equal(eids.sort(), ['a1', 'p1'])
})

// A restart for a newer deploy can cut off the answer while it is being read:
// the receipt is sent again, one write, and nothing is reported.
test('a receipt whose answer a deploy cuts off is sent again and reported nowhere', async () => {
  let reports: unknown[] = [], sends: Request[] = []
  let cut = () =>
    new Response(
      new ReadableStream({
        pull: (c) =>
          c.error(
            Error('Durable Object reset because a newer deploy reached it: b'),
          ),
      }),
    )
  let ns = {
    child: () => ({
      fetch: (request: Request) => {
        sends.push(request)
        return Promise.resolve(
          sends.length == 1 ? cut() : Response.json({ at: 'the hour' }),
        )
      },
    }),
  }
  let env = {
    ERRORS: {
      send: (rows: unknown) => Promise.resolve(void reports.push(rows)),
    },
  } as unknown as Parameters<typeof within>[0]
  equal(
    await within(env, {}, () => recordUse(ns, 'cut-off-app')),
    'the hour',
  )
  equal(sends.length, 2)
  equal(
    sends[0].headers.get(IDEMPOTENCY),
    sends[1].headers.get(IDEMPOTENCY),
  )
  equal(reports, [])
})

// A receipt an overloaded store refuses is sent again on the receipt's clock
// (resets.ts `backoff.crowded`): `asked` is answered once every resend's pause
// has passed.
let resent = async <T>(time: ReturnType<typeof clock>, asked: Promise<T>) => {
  for (let pause of backoff.crowded) await time.advance(pause)
  return await asked
}

test('a receipt an overloaded store refuses through every resend is reported once and held back a minute', async () => {
  let sends = 0, reports: unknown[] = []
  let refusals = backoff.crowded.length + 1
  let time = clock()
  let ns = {
    child: () => ({
      fetch: () =>
        ++sends <= refusals
          ? Promise.reject(Object.assign(
            Error(
              'Durable Object is overloaded. Requests queued for too long.',
            ),
            { overloaded: true },
          ))
          : Promise.resolve(Response.json({ at: '2099-01-01T00:00:00.000Z' })),
    }),
  }
  let env = {
    ERRORS: {
      send: (rows: unknown) => Promise.resolve(void reports.push(rows)),
    },
  } as unknown as Parameters<typeof within>[0]
  let use = () => within(env, {}, () => recordUse(ns, 'busy-app', time))
  let answers = [await resent(time, use()), await use()]
  await time.advance(REST)
  answers.push(await use(), await use())
  equal({ answers, sends, reports: reports.length }, {
    answers: [
      null,
      null,
      '2099-01-01T00:00:00.000Z',
      '2099-01-01T00:00:00.000Z',
    ],
    sends: refusals + 1,
    reports: 1,
  })
})

// Isolates of one colo: each its own namespace (its own holds), one shared
// cache. The store answers the hour's end, or refuses as overloaded.
let colo = (refuse = () => false) => {
  let sends = 0, reports: unknown[] = [], shelf = new Map<string, string>()
  let time = clock()
  let isolate = () => ({
    child: () => ({
      fetch: () => {
        sends++
        return refuse()
          ? Promise.reject(Object.assign(
            Error('Durable Object is overloaded. Requests queued too long.'),
            { overloaded: true },
          ))
          : Promise.resolve(
            Response.json({ at: useUntil(time.now()) }),
          )
      },
    }),
  })
  let cache = () =>
    Promise.resolve({
      match: (req: Request) =>
        Promise.resolve(
          shelf.has(req.url) ? new Response(shelf.get(req.url)) : undefined,
        ),
      put: async (req: Request, res: Response) =>
        void shelf.set(req.url, await res.text()),
    })
  let env = {
    ERRORS: {
      send: (rows: unknown) => Promise.resolve(void reports.push(rows)),
    },
  } as unknown as Parameters<typeof within>[0]
  let use = (ns: Children, shelved = cache) =>
    within(env, {}, () => recordUse(ns, 'crawled-app', time, shelved))
  return { isolate, use, time, sent: () => sends, reports }
}

test('isolates of one colo send an app one use receipt an hour between them', async () => {
  let c = colo()
  let answers = []
  for (let i = 0; i < 5; i++) answers.push(await c.use(c.isolate()))
  let first = c.sent()
  await c.time.advance(3_600_000)
  await c.use(c.isolate())
  equal({ first, after: c.sent(), same: new Set(answers).size }, {
    first: 1,
    after: 2,
    same: 1,
  })
})

test('a colo holds back a receipt an overloaded store refused through every resend for a minute', async () => {
  let down = true
  let c = colo(() => down)
  await resent(c.time, c.use(c.isolate()))
  for (let i = 0; i < 4; i++) await c.use(c.isolate())
  let refused = c.sent()
  down = false
  await c.time.advance(REST)
  let at = await c.use(c.isolate())
  equal({ refused, sent: c.sent(), took: at != null }, {
    refused: backoff.crowded.length + 1,
    sent: backoff.crowded.length + 2,
    took: true,
  })
})

test('a receipt an overloaded store refused once is taken by its resend', async () => {
  let refusals = 1
  let c = colo(() => refusals-- > 0)
  let at = await resent(c.time, c.use(c.isolate()))
  equal({ took: at != null, sent: c.sent(), reports: c.reports.length }, {
    took: true,
    sent: 2,
    reports: 0,
  })
})

test('a colo cache that fails is asked around and reported', async () => {
  let c = colo()
  let broken = () => Promise.reject(Error('cache unavailable'))
  let at = await c.use(c.isolate(), broken)
  equal({ took: at != null, sent: c.sent(), reported: c.reports.length > 0 }, {
    took: true,
    sent: 1,
    reported: true,
  })
})

test('a use another request in the isolate is asking for is left to it, never awaited', async () => {
  let c = colo()
  let ns = c.isolate()
  let first = c.use(ns, () => new Promise(() => {}))
  let second = await c.use(ns)
  equal({ second, sent: c.sent() }, { second: null, sent: 0 })
  void first
})

// The directory's door over a graph in memory, on a clock the test turns.
let door = async () => {
  let vocab = loadVocab([useDoc, {
    $defs: {
      entity: { component: true, properties: {} },
      person: { component: true, properties: {} },
      email: { component: true, properties: { address: { type: 'string' } } },
    },
  }])
  let g = graph({ storage: ram(vocab), vocab })
  let time = clock(Date.parse('2026-10-01T12:10:00.000Z'))
  await g.apply([{ entity: { eid: 'app' }, used: {} }], {
    trusted: true,
    stamp: false,
  })
  let writes = 0
  let send = async (path: string, body: unknown, method = 'POST') => {
    let answer = await taking(
      new Request(`http://store${path}`, {
        method,
        ...method == 'POST' && { body: JSON.stringify(body) },
      }),
      {
        read: (q) => g.read(q),
        write: (
          rows,
        ) => (writes++, g.apply(rows, { trusted: true, stamp: false })),
        clock: time,
      },
    )
    let { at } = await answer.json() as { at?: string }
    return [answer.status, at]
  }
  return { send, time, g, writes: () => writes }
}

test("the first receipt of an hour is written and answered with the hour's end", async () => {
  let d = await door()
  let first = await d.send(USED, { eid: 'app', word: 'changed' })
  await d.time.advance(60_000)
  let again = await d.send(USED, { eid: 'app', word: 'changed' })
  let within = d.writes()
  await d.time.advance(3_600_000)
  let next = await d.send(USED, { eid: 'app', word: 'changed' })
  let [row] = await d.g.read('.entity.eid=app') as {
    changed?: { at: string }
  }[]
  equal(
    { first, again, within, next, writes: d.writes(), at: row.changed?.at },
    {
      first: [200, '2026-10-01T13:00:00.000Z'],
      again: [200, '2026-10-01T13:00:00.000Z'],
      within: 1,
      next: [200, '2026-10-01T14:00:00.000Z'],
      writes: 2,
      at: '2026-10-01T13:11:00.000Z',
    },
  )
})

test('a receipt that names nothing it can keep writes nothing', async () => {
  let d = await door()
  let answers = [
    await d.send(USED, {}),
    await d.send(USED, { eid: 'nobody' }),
    await d.send(TRANSLATED, { eid: 'app', spelling: '.pulse' }),
    await d.send(USED, {}, 'GET'),
  ].map(([status]) => status)
  equal([answers, d.writes()], [[400, 404, 400, 404], 0])
})
