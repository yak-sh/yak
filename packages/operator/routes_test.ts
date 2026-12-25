import { equal, test } from '@yaks/testing'
import { operatorMemory } from './testing.ts'

let store = operatorMemory()
let ask = (path: string, body: unknown, headers: Record<string, string>) =>
  store.handler!(
    new Request(`https://store/result/${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
  )
let as = (person: string) => ({ 'x-yak-kernel': '1', 'x-yak-person': person })
let ada = crypto.randomUUID(), ben = crypto.randomUUID()
let kept = await (await ask('keep', { value: { n: [1, 2] } }, as(ada))).json()

test('a kept result is read by the person the kernel names, and nobody else', async () => {
  equal(await (await ask('read', { id: kept.id }, as(ada))).json(), {
    n: [1, 2],
  })
  equal(
    await (await ask('query', { id: kept.id, query: '.n[1]' }, as(ada))).json(),
    { values: [2] },
  )
  equal(await (await ask('has', { id: kept.id }, as(ben))).json(), false)
  // A reader named in the body is not believed.
  let other = await ask('read', { id: kept.id, reader: ada }, as(ben))
  equal(other.status, 403)
  await other.body?.cancel()
})

test('a request without the kernel, or naming nobody, is refused', async () => {
  let outside = await ask('read', { id: kept.id }, { 'x-yak-person': ada })
  let nobody = await ask('read', { id: kept.id }, { 'x-yak-kernel': '1' })
  equal([outside.status, nobody.status], [403, 403])
  await outside.body?.cancel()
  await nobody.body?.cancel()
})

test("the store's routes leave its raw graph doors shut", async () => {
  let answer = await store.handler!(
    new Request('https://store/query?q=.doc', { headers: as(ada) }),
  )
  equal(answer.status, 404)
})
