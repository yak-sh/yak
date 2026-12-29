// What outlives an erased app, person or space is taken by the purge every
// erase ends in.
import { type Bundle, dead, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { trashDoor } from '@yaks/store/graph-trash'
import { equal, test } from '@yaks/testing'
import { vocab } from './restore_fixture_test.ts'

let row = (eid: string, comps: Record<string, unknown>) =>
  ({ entity: { eid }, ...comps }) as Bundle
let files = Array.from(
  { length: 60 },
  (_, i) => row(`file${i}`, { written: { app: 'lists', path: `${i}.html` } }),
)
let rows = [
  row('home', { space: { slug: 'home', store: 'home' } }),
  row('lists', { app: { space: 'home', slug: 'lists' } }),
  row('notes', { app: { space: 'home', slug: 'notes' } }),
  row('ann', { person: {} }),
  ...files,
  row('draft', { app_draft: { app: 'lists', commit: 'c1' } }),
  row('desk', { draft_writer: { draft: 'draft' } }),
  row('session', { browser_session: { person: 'ann', via: 'home' } }),
  row('other', { written: { app: 'notes', path: 'index.html' } }),
]
let mine = [...files.map((b) => b.entity.eid), 'draft', 'desk', 'session']

let directory = async (...gone: string[]) => {
  let g = graph({ vocab, storage: ram(vocab) })
  await g.apply(rows, { trusted: true })
  await g.apply(gone.map((eid) => row(eid, { tombstone: {} })), {
    trusted: true,
  })
  let purge = async (...eids: string[]) =>
    (await trashDoor(
      new Request('http://store/trash/purge-entities', {
        method: 'POST',
        headers: { 'x-yak-kernel': '1' },
        body: JSON.stringify({ eids }),
      }),
      g,
      true,
    )).status
  let live = async (eids: string[]) =>
    (await g.get(eids)).filter((b) => !dead(b)).map((b) => b.entity.eid)
  return { g, purge, live }
}

let erased = await directory('lists', 'ann')
let status = await erased.purge('lists', 'ann')
test('a purge takes every server-owned row about what died, and its copies', async () => {
  equal(status, 200)
  equal(await erased.live([...mine, 'other', 'notes']), ['other', 'notes'])
  equal(await erased.g.storage.trash!(mine), [])
})

let standing = await directory()
await standing.purge('lists', 'ann')
test('a purge takes nothing of what still stands', async () => {
  equal((await standing.live(mine)).length, mine.length)
})
