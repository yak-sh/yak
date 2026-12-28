import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import type { Bundle, Comp } from '@yaks/graph'
import { operatorApi } from '@yaks/operator/operator-api'
import { operatorStore } from './operator-store.ts'
import { durable } from '../../packages/durable-object/testing.ts'
import {
  conversationOf,
  operatorFrames,
  standingAt,
} from '@yaks/operator/operator-host'
import { rows } from '@yaks/operator/operator-view'
import { namer } from '@yaks/session/conversation-data'
import { recentOf } from '@yaks/operator/operator-glance'
import { rootOf } from '@yaks/operator/operator-root'
import { talking } from '@yaks/operator/testing-conversations'
import { state } from './testing.ts'

let space = crypto.randomUUID(), person = crypto.randomUUID()
let store = await operatorStore(durable())
let root = rootOf(space, person), other = crypto.randomUUID()
let ids: string[] = [crypto.randomUUID(), crypto.randomUUID()]
let foreign = crypto.randomUUID()
let held = { space, person, role: 'owner' as const }
let entry = (eid: string, session: string, body: string): Bundle => ({
  entity: { eid },
  entry: { session },
  content: { body },
})
await store.g.apply([
  { entity: { eid: root }, session: {}, operator_session: { space, person } },
  {
    entity: { eid: other },
    session: {},
    operator_session: { space, person: other },
  },
  entry(ids[0], root, 'Pruning canary one'),
  entry(ids[1], root, 'Pruning canary two'),
  entry(foreign, other, 'Other person'),
], { trusted: true })
let frames = operatorFrames(store)
let page = talking(frames, person, space)
await page.ready()
let door = operatorApi(store, state(), {
  seat: () => Promise.resolve('owner'),
  talks: frames.talks,
})
let edit = (ids: string[], restore = false) =>
  door.answer(
    new Request('https://builder/api/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        ids.map((eid) => ({
          entity: { eid },
          archived: restore ? null : {},
        })),
      ),
    }),
    { person, space },
  )
let before = await standingAt(store, root, held)
let response = await edit(ids)
let after = await standingAt(store, root, held)
let shown = await conversationOf(store, '/operator', root)
let archived = await store.g.get(ids)
let doc =
  parseHTML(rows(archived, namer({})).map((r) => r.html).join('')).document
// The SQLite store's full-text search indexes archived entries too.
let found = await store.g.read('Pruning .entry *')
let glance = await recentOf({ store, space, person } as never)
let refused = await edit([ids[0], foreign], true)
let unchanged = await store.g.get(ids)
await edit(ids, true)
let restored = await store.g.get(ids)
let restoredAt = await standingAt(store, root, held)
let restoredDoc =
  parseHTML(rows(restored, namer({})).map((r) => r.html).join('')).document

test('a person archives a span in one write without losing its words or search hits', () => {
  equal(response!.status, 200)
  equal(archived.map((b) => (b.content as Comp).body), [
    'Pruning canary one',
    'Pruning canary two',
  ])
  equal(archived.every((b) => (b.archived as Comp).by == person), true)
  equal(found.filter((b) => ids.includes(b.entity.eid)).length, 2)
  equal(glance.includes('Pruning canary'), false)
})

test('a line’s menu hides its entries, and restores them once hidden', () => {
  equal(doc.querySelectorAll('.Transcript_Entry-hidden').length, 2)
  equal(restored.every((b) => !b.archived && !!b.content), true)
  equal(restoredDoc.querySelectorAll('.Transcript_Entry-hidden').length, 0)
  for (
    let [page, label] of [[doc, 'Restore'], [restoredDoc, 'Hide']] as const
  ) {
    let hides = [
      ...page.querySelectorAll('[role="menuitem"][data-entry-archive]'),
    ]
    equal(
      hides.map((a) => [a.textContent, a.hasAttribute('data-entry-restore')]),
      [
        [label, label == 'Restore'],
        [label, label == 'Restore'],
      ],
    )
    for (let hide of hides) {
      let line = page.querySelector(
        `[data-context-menu="${hide.closest('[role="menu"]')!.id}"]`,
      )
      equal(line?.matches('.Transcript_Entry > .Transcript_Subject'), true)
    }
  }
})

test('an archive span cannot include another person’s entry, and old-row edits refresh watching pages', () => {
  equal(refused!.status, 403)
  equal(unchanged.every((b) => !!b.archived), true)
  equal(page.steps().filter((s) => s.refresh).length, 2)
})

test('archive and restore change the reconnect cursor without adding a transcript line', () => {
  equal(after == before, false)
  equal(shown.standing, after)
  equal(restoredAt, before)
})
