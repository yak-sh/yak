// A step an app's editor stored (@yaks/workflow `authored`), through the store's
// own doors: it writes as that editor, at the seat the directory gives them when
// it runs, whoever's write set it off.
import { test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import { appStore, storeName } from './directory.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'

let BEN = crypto.randomUUID()
let BEN_EDITS = { 'x-yak-person': BEN, 'x-yak-role': 'editor' }

// Ben's steps, one writing `outputs` each, set off by Ada's row; `before` runs
// once they are stored. Answers a read of the store once every step has run.
let ran = async (
  outputs: ((app: string) => object)[],
  before: (
    dir: Awaited<ReturnType<typeof seeded>>['dir'],
    seat: string,
  ) => Promise<unknown> = () => Promise.resolve(),
) => {
  let p = platform()
  let { env } = p
  let { dir, space, app } = await seeded(env, 'private')
  let seat = crypto.randomUUID()
  await dir.apply({
    entities: [
      { entity: { eid: BEN }, person: {} },
      {
        entity: { eid: seat },
        member: { space: space.eid, person: BEN, role: 'editor' },
      },
    ],
  }, ADA_OWNS)
  let store = appStore(env.STORE, space, app)
  let send = async (rows: object[], as: Record<string, string>) => {
    let res = await store(
      '/apply',
      { method: 'POST', body: JSON.stringify(rows) },
      as,
    )
    assertEquals(res.status, 200, await res.text())
  }
  let read = async (q: string): Promise<Bundle[]> =>
    (await store(`/query?q=${encodeURIComponent(q)}`, {}, ADA_OWNS)).json()
  await send(
    outputs.map((output) => ({
      entity: { eid: crypto.randomUUID() },
      step: {
        match: '$o .doc.title=asked',
        write: [{ entity: { eid: '$n' }, ...output(app.eid) }],
      },
    })),
    BEN_EDITS,
  )
  await before(dir, seat)
  await send(
    [{ entity: { eid: crypto.randomUUID() }, doc: { title: 'asked' } }],
    ADA_OWNS,
  )
  await until(async () => {
    await p.object(storeName(space, app)).alarm()
    await p.settled()
    let runs = await read('.effect.handler=step_run&.effect.state=pending&*')
    return runs.every((b) => Number((b.effect as Comp).attempts) > 0)
  }, { label: 'the steps ran' })
  return { read, [Symbol.asyncDispose]: () => p[Symbol.asyncDispose]() }
}

let answer = () => ({ doc: { title: 'answered' } })

test("an editor's step writes as them, and no owner's grant", async () => {
  await using w = await ran([
    answer,
    (app) => ({ grant: { app, person: BEN, access: 'owner' } }),
  ])
  let by = (await w.read('.doc.title=answered&?created'))
    .map((b) => (b.created as Comp).by)
    .map((by) => typeof by == 'string' ? by : (by as { eid: string }).eid)
  assertEquals(by, [BEN])
  assertEquals(
    (await w.read('.grant.access=owner&*'))
      .filter((b) => JSON.stringify(b.grant).includes(BEN)),
    [],
  )
})

test('the step of an editor who lost their seat writes nothing', async () => {
  await using w = await ran(
    [answer],
    (dir, seat) =>
      dir.apply(
        { entities: [{ entity: { eid: seat }, $delete: true }] },
        ADA_OWNS,
      ),
  )
  assertEquals(await w.read('.doc.title=answered'), [])
})
