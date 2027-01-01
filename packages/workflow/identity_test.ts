// Step output identities through independent stores, replay and explicit rerun.

import { type Bundle, type Comp, dead, identityEid, mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { tick } from '@yaks/wake'
import { bindingKey, rerun } from './mod.ts'
import { ask, fixture } from './testing.ts'

let order = { entity: { eid: 'o1' }, order: { item: 'kettle' } }
let touch = { entity: order.entity, order: { item: 'teapot' } }
let packing = {
  ...ask,
  write: [...ask.write, {
    entity: { eid: '$note' },
    note: { text: '$c' },
  }],
}

for (let when of ['write', 'commit']) {
  test(`${when} steps make one set of rows after syncing independent runs`, async () => {
    let a = fixture(), b = fixture()
    // Local numbering can differ without changing what the step makes.
    await b.apply([{
      entity: { eid: 'unrelated' },
      note: { text: 'Elsewhere' },
    }])
    for (let store of [a, b]) {
      await store.flow('orders', { ...packing, when })
      await store.apply([order])
    }
    let output = (store: typeof a) => store.read('.made&?call&?note')
    let fromA = await output(a), fromB = await output(b)
    equal(
      (fromA.find((b) => b.note)!.note as Comp).text,
      fromA.find((b) => b.call)!.entity.eid,
    )
    let payload = (rows: Bundle[]) =>
      rows.map(({ entity, made, call, note }) => ({
        eid: entity.eid,
        made,
        call,
        note,
      })).sort((a, b) => a.eid.localeCompare(b.eid))
    // Exchange each store's already-admitted output, as sync applies it.
    await a.g.apply(fromB, { trusted: true, replica: true, stamp: false })
    await b.g.apply(fromA, { trusted: true, replica: true, stamp: false })
    equal((await output(a)).length, 2)
    equal((await output(b)).length, 2)
    equal(payload(fromA), payload(fromB))
    for (let store of [a, b]) {
      await store.apply([touch])
      equal(payload(await output(store)), payload(fromA))
    }
  })
}

test('ordinary repeats protect edited and deleted output, even without made', async () => {
  let { apply, g, read } = fixture()
  await apply([{
    entity: { eid: ask.eid },
    step: { match: ask.match, write: packing.write },
  }])
  await apply([order])
  let [call] = await read('.call')
  let [note] = await read('.note')
  await apply([
    { entity: call.entity, call: { name: 'edited' } },
    { entity: note.entity, $delete: true },
  ])
  await apply([touch])
  equal((await read('.call')).map((b) => (b.call as Comp).name), ['edited'])
  equal(await read('.note'), [])
  // Even if all output was deleted, the original eids are not recreated.
  await apply([{ entity: call.entity, $delete: true }])
  await apply([{ ...touch, order: { item: 'pot' } }])
  equal(await read('.call'), [])
  equal(
    (await g.get([call.entity.eid, note.entity.eid])).filter(dead).length,
    2,
  )
})

test('ordinary repeats recognize a legacy made row; explicit rerun creates a different eid', async () => {
  let { apply, g, read, flow, settle } = fixture()
  await apply([order])
  await flow('orders', ask)
  let kase = identityEid('workflow_case', ['orders', order.entity.eid])
  let legacy = mint()
  let binding = bindingKey({
    entities: [order.entity.eid],
    vars: { o: order.entity.eid },
  })
  await apply([
    {
      entity: { eid: kase },
      workflow_case: { workflow: 'orders', for: order.entity.eid },
    },
    {
      entity: { eid: legacy },
      call: { name: 'pack', args: { order: order.entity.eid } },
      made: { case: kase, step: ask.eid, binding },
    },
  ])
  await apply([touch])
  equal((await read('.call')).map((b) => b.entity.eid), [legacy])
  await rerun(g, ask.eid, [kase])
  await settle()
  let rows = await read('.call')
  equal(rows.length, 2)
  equal(rows.some((b) => b.entity.eid == legacy), true)
})

test('a bare scheduled step creates distinct output on distinct firings', async () => {
  let { g, apply, read, settle } = fixture()
  await apply([order, {
    entity: { eid: ask.eid },
    step: { match: ask.match, write: packing.write },
    wake: { at: '2026-11-27T00:00:00Z', every: '1d' },
  }])
  for (let day of [27, 28]) {
    await tick(g, Date.parse(`2026-11-${day}T01:00:00Z`))
    await settle()
  }
  equal((await read('.call')).length, 2)
  equal(await read('.workflow_case'), [])
})

test('a repeat does not bring back a deleted case', async () => {
  let { apply, read, flow } = fixture()
  await flow('orders', { ...ask, match: '$o .order, order.item=$item' })
  await apply([order])
  let [kase] = await read('.workflow_case')
  await apply([{ entity: kase.entity, $delete: true }])
  await apply([touch])
  equal(await read('.workflow_case'), [])
  equal((await read('.call')).length, 1)
})
