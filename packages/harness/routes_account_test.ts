// Which account another host's step is asked on: `POST /model/account` answers
// as this machine's own router does, and `POST /model/step` signs with the
// account it gave or refuses.
import { link } from '@yaks/edge'
import type { Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid, limitRows, type Model, ModelError } from '@yaks/model'
import { ACCOUNT, accountFrom, forwarding, PATH } from '@yaks/model/step'
import { equal, test } from '@yaks/testing'
import { memoryHost } from './memory_host.ts'
import { routes } from './routes.ts'

let claude = identityEid('provider', ['claude'])
let opus = identityEid('model', ['opus'])
let A = '/fixture/a', B = '/fixture/b'
let hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString()
let week = (home: string, used: number) => ({
  provider: 'claude',
  account: accountEid(home),
  window: 10080,
  used,
  overage: false,
  resets: hours(96),
})

// A machine with two Claude accounts, each `used` percent through a week that
// is three sevenths gone, and what its steps were signed with.
let machine = async (used: [number, number]) => {
  let host = memoryHost()
  let signed: (string | undefined)[] = []
  let ask: Model = (req) => {
    signed.push(req.account)
    return Promise.resolve({
      id: 'r1',
      model: req.model,
      items: [{ kind: 'assistant', text: 'Hello' }],
      limits: [week(req.account!, 77)],
    })
  }
  let ordinary: Model = () =>
    Promise.reject(new Error('asked with no account chosen'))
  await host.graph.apply([
    {
      entity: { eid: claude },
      provider: { name: 'claude', transport: 'process', offered: true },
    },
    {
      entity: { eid: opus },
      model: { name: 'opus', grade: 'strong', context: 200_000 },
    },
    { ...link(claude, 'serves', opus), serves: { name: 'opus-1' } },
    ...[A, B].map((home) => ({
      entity: { eid: accountEid(home) },
      account: { home, provider: claude, offered: true },
    })),
    ...limitRows([week(A, used[0])], hours(-1)),
    ...limitRows([week(B, used[1])], hours(-1)).filter((b) => b.rate_limit),
  ], { trusted: true })
  let doors = routes(host, {
    serve: ['claude'],
    providers: {
      claude: Object.assign(ordinary, {
        subscription: { plan: 'claude' as const, model: ask },
      }),
    },
    env: () => undefined,
  })
  let fetch = (async (at: string, init?: RequestInit) => {
    let req = new Request(at, init)
    let path = new URL(req.url).pathname
    return await doors.find((d) => d.path == path)!.handle(req)
  }) as typeof globalThis.fetch
  return {
    host,
    signed,
    given: (using: Comp, continuing = false) =>
      accountFrom(fetch, { using, continuing }),
    step: (account?: string) =>
      forwarding({ fetch })({
        model: 'opus',
        items: [{ kind: 'user', text: 'Hi' }],
        tools: [],
        ...account ? { account } : {},
      }).then(() => 'answered', (e) => (e as ModelError).code),
  }
}

let under = await machine([30, 5])
test('a tier is given the account furthest under pace, with the names the asking host records', async () => {
  let { home, model, provider, using } = await under.given({ grade: 'strong' })
  equal([home, provider, using?.account], [B, 'claude', accountEid(B)])
  equal(model, { name: 'opus', grade: 'strong', context: 200_000 })
})

let named = await machine([5, 30])
test('a model named without a tier is held to the same pace', async () => {
  equal((await named.given({ model: opus })).home, A)
})

let over = await machine([80, 90])
test('over pace on every account, only work a person waits on is given one', async () => {
  for (let using of [{ grade: 'strong' }, { model: opus }]) {
    let waits = await over.given(using)
    equal([!!waits.spent, waits.home], [true, undefined])
    equal((await over.given({ ...using, realtime: true })).home, A)
  }
})

let full = await machine([100, 100])
test('at the limit nobody is given an account, and no step is answered', async () => {
  let { spent } = await full.given({ grade: 'strong', realtime: true })
  equal([!!spent, await full.step(), full.signed], [true, 'limit', []])
})

let steps = await machine([30, 5])
test('a step is signed with the account it names, never one this machine does not offer', async () => {
  equal([await steps.step(A), await steps.step('/etc')], ['answered', 'limit'])
  equal(steps.signed, [A])
  let rows = await steps.host.graph.read('.rate_limit&.fields=rate_limit')
  let kept = rows.map((b) => b.rate_limit as Comp)
    .find((r) => r.account == accountEid(A))
  equal(kept?.used, 77)
})

let closed = memoryHost()
test('a machine that serves no provider opens neither path', () => {
  equal(
    routes(closed, {}).filter((r) => r.path == PATH || r.path == ACCOUNT),
    [],
  )
})
