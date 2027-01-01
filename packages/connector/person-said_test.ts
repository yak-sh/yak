// Where the person's words go once heard (./person-said.ts `keeping`): the
// space's Operator store and the person's machine, each on its own. A
// machine that is away is the usual case; anything else it answers is a
// defect, and so is a store that could not keep them.
import { equal, test } from '@yaks/testing'
import { keeping, type Said, SAID_PATH } from './person-said.ts'

let answer = (status: number, code?: string) => () =>
  Promise.resolve(Response.json(code ? { error: { code } } : {}, { status }))

// What one message did with a machine answering `machine`, a store that
// keeps or throws.
let heard = async (
  machine: (() => Promise<Response>) | null,
  keep: (said: Said) => Promise<unknown> = () => Promise.resolve(),
) => {
  let kept: string[][] = [], sent: unknown[] = [], reported: string[] = []
  await keeping<string>({
    person: 'ada',
    agent: 'ChatGPT',
    conversation: 'c1',
    space: (args) => Promise.resolve(String(args.space ?? 'own')),
    keep: (space, said) => (kept.push([space, said.words]), keep(said)),
    machine: () =>
      Promise.resolve(
        machine &&
          (async (url: string | URL | Request, init?: RequestInit) => {
            sent.push([
              new URL(String(url)).pathname,
              JSON.parse(String(init?.body)),
            ])
            return await machine()
          }) as typeof fetch,
      ),
    report: (e) => void reported.push(String((e as Error).message)),
  })(' Use Plaid production ', { space: 'ledger' }, 0)
  return { kept, sent, reported }
}

test('the words are kept in the space the call names and sent to the machine', async () => {
  let { kept, sent, reported } = await heard(answer(200))
  equal(kept, [['ledger', 'Use Plaid production']])
  let [[path, { id, ...body }]] = sent as [string, Record<string, unknown>][]
  equal([path, typeof id], [SAID_PATH, 'string'])
  equal(body, {
    conversation: 'c1',
    client: 'ChatGPT',
    words: 'Use Plaid production',
    at: '1970-01-01T00:00:00.000Z',
  })
  equal(reported, [])
})

test('a machine away or no tunnel at all is no defect', async () => {
  for (let away of ['no_tunnel', 'no_gateway', 'unreached']) {
    equal((await heard(answer(502, away))).reported, [])
  }
  equal((await heard(null)).reported, [])
})

test('a machine that refuses them is reported, and the store still keeps them', async () => {
  let { kept, reported } = await heard(answer(500))
  equal(kept.length, 1)
  equal(reported.length, 1)
})

test('a store that could not keep them is reported, and the machine still hears', async () => {
  let { sent, reported } = await heard(
    answer(200),
    () => Promise.reject(new Error('store down')),
  )
  equal(sent.length, 1)
  equal(reported, ['store down'])
})

// Words yaks.app told a session: kept once as an entry of that conversation's
// session, framed as told by yaks.app, and never in another conversation.
import { keepTold, saidSession } from './person-said.ts'

test('words told to a session are kept once, in that conversation only', async () => {
  let store = new Map<string, Record<string, unknown>>()
  let g = {
    get: (eids: string[], _comps: string[]) =>
      Promise.resolve(eids.map((e) => store.get(e) ?? { entity: { eid: e } })),
    apply: (bundles: { entity: { eid: string } }[]) => {
      for (let b of bundles) {
        store.set(b.entity.eid, b as Record<string, unknown>)
      }
      return Promise.resolve()
    },
  }
  let said = {
    person: 'ada',
    agent: 'ChatGPT',
    conversation: 'c1',
    words: 'Plaid is live',
  }
  let first = await keepTold(g as never, 'ledger', said)
  let again = await keepTold(g as never, 'ledger', said)
  equal([first.fresh, again.fresh, first.entry == again.entry], [
    true,
    false,
    true,
  ])
  let row = store.get(first.entry) as {
    channel: { framing: string }
    entry: { session: string }
    content: { body: string }
  }
  equal([
    row.content.body,
    row.entry.session == saidSession(said),
    /yaks\.app/.test(row.channel.framing),
  ], ['Plaid is live', true, true])
  let other = await keepTold(g as never, 'ledger', {
    ...said,
    conversation: 'c2',
  })
  equal(other.entry == first.entry, false)
})
