import { equal, test, throws } from '@yaks/testing'
import { type Bundle, type Comp, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { effects } from './effects.ts'
import { reachDoc } from './vocab.ts'

let vocab = loadVocab([reachDoc, {
  $defs: {
    wake: {
      component: true,
      type: 'object',
      properties: { for: { type: 'string' } },
    },
    watch: {
      component: true,
      type: 'object',
      properties: { carry: { type: 'boolean' }, query: { type: 'string' } },
    },
    note: {
      component: true,
      type: 'object',
      properties: {
        text: { type: 'string' },
        seen: { type: 'string', stamped: true },
      },
    },
  },
}])
let ada = mint()

// A store holding one note owed to ada, and `carry_send` run on it once
// against a graph answering `answer`.
let carried = async (answer: (() => Response) | null) => {
  let g = graph({ storage: ram(vocab), vocab })
  let eid = mint(), wanted = mint(), owed = mint()
  await g.apply([{
    entity: { eid },
    note: { text: 'hi', seen: 'here' },
  }, {
    entity: { eid: wanted },
    wake: { for: ada },
    watch: { carry: true, query: '.note' },
  }, {
    entity: { eid: owed },
    carry: { row: eid, wanted },
  }], { trusted: true })
  let sent: Bundle[] = [], waits: unknown[] = [], asked: string[] = []
  let mayRead = true
  let run = effects({ vocab }, {
    reading: async (person, row, query) => {
      equal([person, row, query], [ada, eid, '.note'])
      return mayRead ? (await g.get([row]))[0] : undefined
    },
    reach: (person) => {
      asked.push(person)
      let go = async (url: unknown, init?: RequestInit) => {
        sent.push(await new Request(String(url), init).json())
        return answer!()
      }
      return Promise.resolve(answer && go as typeof fetch)
    },
  }).carry_send
  let go = () =>
    run(
      { kind: 'created', entity: { eid: owed }, name: 'carry' },
      g,
      (b) => g.apply(b, { trusted: true }),
      {
        last: () => false,
        progressed: () => Promise.resolve(),
        defer: (_ms: number, why?: string) => {
          waits.push(why)
          return Promise.resolve()
        },
      } as never,
    )
  let at = async () => ((await g.get([owed]))[0].carry as Comp).at
  return {
    eid,
    go,
    at,
    sent,
    waits,
    asked,
    revoke: () => {
      mayRead = false
    },
  }
}

test('a carried row arrives under its own eid, without what only its store says, and once', async () => {
  let c = await carried(() => Response.json({}))
  await c.go()
  await c.go()
  equal(c.sent, [{ entity: { eid: c.eid }, note: { text: 'hi' } }])
  equal(c.asked, [ada])
  equal(typeof await c.at(), 'string')
})

let AWAY: [string, (() => Response) | null][] = [
  ['nobody linked', null],
  [
    'a tunnel removed',
    () => Response.json({ error: { code: 'no_tunnel' } }, { status: 404 }),
  ],
  ['a machine off', () => new Response(null, { status: 502 })],
]
for (let [name, answer] of AWAY) {
  test(`a row waits while its graph is away: ${name}`, async () => {
    let c = await carried(answer)
    await c.go()
    equal([c.waits.length, await c.at() ?? null], [1, null])
  })
}

test('a graph that refuses a row fails the run, and the row stays owed', async () => {
  let c = await carried(() => new Response('no', { status: 403 }))
  await throws(async () => await c.go())
  equal([c.waits.length, await c.at() ?? null], [0, null])
})

test('a waiting delivery cannot send after its recipient loses access', async () => {
  let c = await carried(() => new Response(null, { status: 502 }))
  await c.go()
  c.revoke()
  await c.go()
  equal([c.sent.length, c.asked.length, c.waits.length], [1, 1, 1])
  equal(await c.at() ?? null, null)
})
