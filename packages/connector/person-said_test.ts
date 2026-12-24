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
