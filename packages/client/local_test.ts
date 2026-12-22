/// <reference lib="deno.ns" />
// A page-only row: wearing `local{}`, it may wear any component, and none of
// it reaches the server, however that component syncs on other rows.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { boxClient, comp, server } from './testing.ts'
import { stash } from './vault.ts'

// One server, one browser: a row the server holds, and a page-only row wearing
// the same component.
let load = async () => {
  let srv = server()
  await srv.graph.apply([{ entity: { eid: 'r1' }, doc: { title: 'Dal' } }])
  let vault = stash()
  let page = boxClient(srv, { vault })
  await page.idle()
  return { srv, vault, page }
}

let wrote = await load()
let shown = wrote.page.watch('.doc')
await wrote.page.idle()
await wrote.page.mutate([{
  entity: { eid: 'spot' },
  local: {},
  doc: { title: 'Mine' },
  recipe: { serves: 2 },
}])
await wrote.page.mutate([{ entity: { eid: 'spot' }, recipe: { serves: 3 } }])
await wrote.page.idle()

test('a page-only row is never sent, on its first write or a later one', async () => {
  assertEquals(await wrote.srv.graph.get(['spot']), [])
  assertEquals(wrote.page.trouble, [])
})

test('a watch shows page-only rows beside the server rows of one component', () => {
  assertEquals(shown.value.map((b) => b.entity.eid).sort(), ['r1', 'spot'])
})

test('a .local watch answers from the page, without the server', () => {
  let mine = wrote.page.watch('.doc&.local')
  assertEquals(mine.ready, true)
  assertEquals(mine.value.map((b) => b.entity.eid), ['spot'])
})

let kept = await load()
await kept.page.mutate([{
  entity: { eid: 'spot' },
  local: {},
  recipe: { serves: 2 },
}])
await kept.page.idle()
kept.page.close()
let next = boxClient(kept.srv, { vault: kept.vault })
await next.idle()
await next.mutate([{ entity: { eid: 'spot' }, recipe: { course: 'dinner' } }])
await next.idle()

test('every component of a page-only row survives a reload, still unsent', async () => {
  assertEquals(comp(next.ent('spot'), 'recipe'), {
    serves: 2,
    course: 'dinner',
  })
  assertEquals(await kept.srv.graph.get(['spot']), [])
})

let dropped = await load()
await dropped.page.mutate([{
  entity: { eid: 'spot' },
  local: {},
  doc: { title: 'Mine' },
}])
await dropped.page.mutate([{ entity: { eid: 'spot' }, $delete: true }])
await dropped.page.idle()

test('deleting a page-only row deletes it here and asks nothing of the server', async () => {
  assertEquals(await dropped.srv.graph.get(['spot']), [])
  assertEquals((await dropped.vault.load()).map((r) => r.eid), [])
  assertEquals(dropped.page.watch('.doc&.local').value, [])
  assertEquals(dropped.page.trouble, [])
})

// The server holds a row under the eid the page keeps to itself.
let heard = await load()
await heard.page.mutate([{
  entity: { eid: 'r1' },
  local: {},
  doc: { title: 'Mine' },
}])
heard.page.watch('.doc')
await heard.page.idle()
await heard.srv.graph.apply([{
  entity: { eid: 'r1' },
  doc: { title: 'Theirs' },
}])
await heard.page.idle()

test('nothing the server says changes a page-only row', () => {
  assertEquals(comp(heard.page.ent('r1'), 'doc').title, 'Mine')
})
