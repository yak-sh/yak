// What a worker reads of an Operator's store for one person of a space, over
// the store's door: never another person's.
import { remoteGraph } from '@yaks/effects/remote-graph'
import { remote } from '@yaks/effects/work'
import type { Bundle } from '@yaks/graph'
import { seenBy, sight } from './operator-access.ts'
import { workerDoor } from './operator-worker-door.ts'
import { equal, test } from '@yaks/testing'
import { operatorMemory } from './testing.ts'

let store = operatorMemory()
let [ada, ben] = [crypto.randomUUID(), crypto.randomUUID()]
let memoryOf = (person: string) => ({
  entity: { eid: crypto.randomUUID() },
  memory: {},
  doc: { title: 'Kept' },
  operator_memory: { person },
})
let [hers, his] = [memoryOf(ada), memoryOf(ben)]
await store.g.apply([
  { entity: { eid: ada }, person: {} },
  { entity: { eid: ben }, person: {} },
  hers,
  his,
], { trusted: true })
let go = async (path: string, init?: RequestInit) =>
  await workerDoor(store, new Request(`http://store${path}`, init)) ??
    new Response(null, { status: 404 })
let door = remote(go)
let graph = remoteGraph(go, {
  vocab: store.vocab,
  claim: { run: crypto.randomUUID(), token: 'none' },
})
let eids = (rows: Bundle[]) => rows.map((b) => b.entity.eid)

test("a member's read over the door leaves out another member's memory", async () => {
  let both = [hers.entity.eid, his.entity.eid]
  for (let [person, own] of [[ada, hers], [ben, his]] as const) {
    let seen = sight(store, { person, member: true })
    let mine = [own.entity.eid]
    equal(eids(await door.tx.read('.memory', seen)), mine)
    equal(eids(await door.tx.get(both, undefined, seen)), mine)
    equal(eids(await door.read('.memory', seen)), mine)
    equal((await door.rows('.memory', seen)).length, 1)
    // The same through the whole graph, and through the reader's view of it.
    equal(eids(await graph.get(both, undefined, seen)), mine)
    let theirs = seenBy({ ...store, g: graph }, { person, member: true })
    equal(eids(await theirs.get(both)), mine)
    equal(eids(await theirs.read('.memory')), mine)
  }
  equal(eids(await door.tx.read('.memory')).sort(), both.sort())
})

test('the kernel writes as the store itself, and reads what it deleted', async () => {
  let eid = crypto.randomUUID()
  let apply = (bundles: unknown[]) =>
    go('/apply', { method: 'POST', body: JSON.stringify(bundles) })
  let at = '2026-01-02T03:04:05.000Z'
  // `delivered` is the store's own to write.
  let sent = await apply([{
    entity: { eid },
    doc: { title: 'Sent' },
    delivered: { at },
  }])
  equal(sent.status, 200)
  equal((await sent.json())[0].entity.eid, eid)
  let read = async (more = '') =>
    await (await go(
      `/query?q=${encodeURIComponent(`.entity.eid=${eid}`)}${more}`,
    ))
      .json()
  equal((await store.g.get([eid]))[0].delivered, { at })
  equal((await apply([{ entity: { eid }, $delete: true }])).status, 200)
  equal(await read(), [])
  equal(!!(await read('&graves=1'))[0].tombstone, true)
})

test('a write is recorded as whom the kernel names, not as its rows say', async () => {
  let eid = crypto.randomUUID()
  let answer = await go('/apply', {
    method: 'POST',
    headers: { 'x-yak-person': ada },
    body: JSON.stringify([{
      entity: { eid },
      doc: { title: 'Hers' },
      $actor: { by: ben },
    }]),
  })
  equal(answer.status, 200)
  let [row] = await store.g.get([eid])
  equal((row.created as { by?: string }).by, ada)
})

test('a write the store refuses is answered as its refusal', async () => {
  let answer = await go('/apply', { method: 'POST', body: '{}' })
  equal(answer.status, 400)
  equal(typeof (await answer.json()).message, 'string')
})
