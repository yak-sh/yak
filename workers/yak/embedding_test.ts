// A store keeps a vector beside each text it searches and ranks by meaning
// over them (embedding.ts, T-59101): `.near` in a query, and words through the
// meaning it lends its host, which memory recall asks.
import { whole } from '@yaks/query'
import { clock, test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { hashEmbedder, pack, TABLE, unit, Withheld } from '@yaks/embedding'
import { mint } from '@yaks/graph'
import { ModelError } from '@yaks/model'
import { driver } from '@yaks/durable-object'
import { col, select, table, val } from '@yaks/sql'
import { doorOf } from '@yaks/store/door'
import { refused } from '@yaks/workerd/defects'
import { runningBells } from '../../packages/effects/testing.ts'
import { bells } from './config.ts'
import { embedding } from './embedding-work.ts'
import type { Env } from './env.ts'
import { Store } from './graph.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { INSTALLS, preparedPlatform as platform, state } from './testing.ts'
import { stamp } from './directory.ts'
import { embeddings } from './metered.ts'
import { modelPage } from '../../packages/workers-ai/testing.ts'
import { DIM, embedder, SPACE } from './embedding.ts'
import { withheld } from '@yaks/billing/withheld'

// Workers AI, stood in for by word buckets: texts sharing words are near.
let words = hashEmbedder(DIM)
let AI = {
  run: async (_model: string, input: unknown) => ({
    data: await Promise.all(
      (input as { text: string[] }).text.map(async (t) => [
        ...await words.embed(t),
      ]),
    ),
  }),
  gateway: () => ({ getUrl: () => Promise.resolve('') }),
}

// The store also holds searchable vocabulary documentation. Rank these notes
// as their own corpus, rather than assuming they are its only embedded rows.
let NOTES = '.entity.eid=hobbit,flight,kitchen'

// A store over an object's state, and its door.
let open = (st: ReturnType<typeof state>) => {
  let store: Store = new Store(st, {
    AI,
    ...runningBells(Object.values(bells), () => store, (go, name) => ({
      ...embedding({ AI } as unknown as Env, { go, space: null, store: name }),
      ...Object.fromEntries(INSTALLS.map((e) => [e, () => {}])),
    })),
  })
  return { store, door: metaOf(doorOf((r) => store.fetch(r), 'ada/notes')) }
}

// An app's store holding three notes, embedded from its alarm.
let notes = async (st = state()) => {
  let { store, door } = open(st)
  await door.apply([
    { entity: { eid: 'hobbit' }, doc: { title: 'a burglar meets a dragon' } },
    { entity: { eid: 'flight' }, doc: { title: 'a dragon meets a burglar' } },
    { entity: { eid: 'kitchen' }, doc: { title: 'what cooks do at night' } },
  ], KERNEL)
  let near = (q: string) =>
    door.query(whole(`${NOTES}&${q}`)).then((rows) =>
      rows.map((b) => b.entity.eid)
    )
  await until(async () => {
    await store.alarm()
    return (await near('.near=hobbit')).length == 2
  })
  return { door, near }
}

test('a store answers .near from its own vectors, closest first', async () => {
  let { near } = await notes()
  assertEquals(await near('.near=hobbit&.order=similar'), [
    'flight',
    'kitchen',
  ])
  assertEquals(await near('.near=hobbit&.order=similar&.limit=1'), ['flight'])
})

test('deployment of vectors in another space re-embeds them all', async () => {
  let st = state()
  await notes(st)
  let sql = driver(st.storage)
  sql.query({
    t: 'update',
    table: TABLE,
    set: {
      model: val(`${SPACE}#256`),
      hash: val(''),
      vec: val(pack(unit(new Float32Array(256).fill(1)))),
    },
  })
  let { store: deployment } = open(st)
  await deployment.fetch(
    new Request('http://store/vocab', {
      method: 'POST',
      headers: { 'x-store': 'ada/notes', 'x-yak-kernel': '1' },
      body: '{}',
    }),
  )
  let { store, door } = open(st)
  let near = (q: string) =>
    door.query(whole(`${NOTES}&${q}`)).then((rows) =>
      rows.map((b) => b.entity.eid)
    )
  await until(async () => {
    await store.alarm()
    return (await near('.near=hobbit')).length
  })
  assertEquals(await near('.near=hobbit&.order=similar'), [
    'flight',
    'kitchen',
  ])
  let spaces = () =>
    sql.query(select({
      cols: [col('model')],
      from: table(TABLE),
      distinct: true,
    }))
  // The notes becoming searchable does not mean the rest of the store's
  // migration has finished: schema documentation runs in the same sweep.
  await until(async () => {
    await store.alarm()
    return spaces().every((r) => r.model == SPACE)
  })
  assertEquals(spaces(), [{ model: SPACE }])
})

let { env, dir } = platform('embedding budget')
let time = clock(Date.parse('2026-12-20T00:00:00Z'))
let renewal = Date.parse('2027-01-01T00:00:00Z')
let eid = mint()
await stamp(env, {
  entities: [{
    entity: { eid },
    space: { slug: 'spent', store: 'spent' },
    budget: { dollars: 0.2 },
    starter: { dollars: 0 },
    meter: { month: '2026-12', models: 0.2 },
  }],
})

test("a space's spent budget refuses embeddings before submission and renews", async () => {
  let asked = 0
  let bind = {
    ...env,
    CLOCK: { ...time, pause: () => Promise.resolve() },
    MODEL_FETCH: () => Promise.resolve(modelPage(0.15, 0, 8192)),
    AI: {
      ...AI,
      run: (model: string, input: unknown) => {
        asked++
        return AI.run(model, input).then((answer) => ({
          ...answer,
          usage: { prompt_tokens: 3, completion_tokens: 0 },
        }))
      },
    },
  }
  let model = embedder({
    ...bind,
    AI: withheld(embeddings(bind, () => dir.at(eid)), time.now),
  })!
  let error = await Promise.resolve(model.embed('a text')).catch((e) => e)
  assertEquals(
    [error instanceof Withheld, error.until, refused(error), asked],
    [true, renewal, true, 0],
  )
  await time.advance(renewal - time.now())
  assertEquals([(await model.embed('a text')).length, asked], [DIM, 1])
})

test('a provider limit is not a space budget refusal', async () => {
  let limit = new ModelError('limit', 'provider credits ran out')
  let ai = withheld({ run: () => Promise.reject(limit) })
  assertEquals(await ai.run().catch((error) => error === limit), true)
})
