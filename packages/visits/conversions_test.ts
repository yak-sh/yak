import { equal, test } from '@yaks/testing'
import { system } from '@yaks/fp'
import { type Network, tell } from './conversions.ts'
import { meta } from './meta-ads.ts'

let c = {
  told: 'signup' as const,
  id: 'e1',
  url: 'https://yaks.app/login',
  at: 5,
  ip: '',
  agent: 'Safari',
  came: { at: 5, said: { fbclid: 'Ab1', oclid: 'Cd2' } },
}
let env = { META_DATASET: '22', META_CONVERSIONS_TOKEN: 'tok' }
let once: Network<typeof env> = {
  name: 'once',
  click: 'oclid',
  request: () =>
    new Request('https://ads.test/', { method: 'POST', body: '{}' }),
}
let telling = async (network: Network<typeof env>, statuses: number[]) => {
  let ids: unknown[] = [], seen: string[] = []
  await tell(env, c, [network], async (input) => {
    ids.push((await (input as Request).json()).data?.[0].event_id)
    return new Response(null, { status: statuses[ids.length - 1] })
  }, {
    clock: { ...system, pause: () => Promise.resolve() },
    observe: (event) => void seen.push(event.kind),
  })
  return { ids, seen }
}

test('a network that dedupes is sent the same event again until it answers', async () => {
  let { ids, seen } = await telling(meta, [503, 200])
  equal(ids, ['e1', 'e1'])
  equal(seen, ['attempt-failed', 'answered'])
  equal((await telling(meta, [503, 503, 503, 200])).ids.length, 3)
})

test('a refused conversion is sent once', async () => {
  equal((await telling(meta, [400, 200])).ids.length, 1)
})

test('a network that does not dedupe is sent a conversion once', async () => {
  let { ids, seen } = await telling(once, [503, 200])
  equal([ids.length, seen], [1, ['attempt-failed']])
})
