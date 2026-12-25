// The admin's Letters and Replays pages, drawn from what a directory and a
// recorder's store answer.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { mint } from '@yaks/graph'
import { markup } from '@yaks/html'
import { parseHTML } from 'linkedom'
import { lettersAt } from './admin-letters-view.ts'
import type { AdminView } from '@yaks/dashboard/admin-nav'
import { replayEvents, replaysAt } from './admin-replays-view.ts'

let drawn = (view: AdminView) =>
  parseHTML(`<main>${markup(view.body)}</main>`).document
let texts = (d: ParentNode, s: string) =>
  [...d.querySelectorAll(s)].map((e) => e.textContent)

test('a trial lists its letters by space, and an unknown one is missing', async () => {
  let trial = mint(), ada = mint(), bo = mint()
  let letter = (space: string, title: string) => ({
    entity: { eid: mint() },
    outreach_letter: { trial, space, stage: 'new', dollars: 0.01 },
    doc: { title, body: 'Hello' },
  })
  let dir = {
    trials: () =>
      Promise.resolve([{
        entity: { eid: trial },
        created: { at: '2026-12-01T00:00:00Z' },
        outreach_trial: { changelog: 'Maps\nand more' },
        outreach_written: { letters: 2, dollars: 0.02 },
      }]),
    letters: () =>
      Promise.resolve([letter(bo, 'To Bo'), letter(ada, 'To Ada')]),
    read: () =>
      Promise.resolve([
        { entity: { eid: ada }, space: { slug: 'ada' } },
        { entity: { eid: bo }, space: { slug: 'bo' } },
      ]),
    count: () => Promise.resolve(0),
  } as unknown as Parameters<typeof lettersAt>[0]
  let list = drawn(await lettersAt(dir))
  assertEquals(
    list.querySelector(`a[href="/admin/letters/${trial}"]`)?.textContent
      ?.includes('Maps'),
    true,
  )
  let page = await lettersAt(dir, trial)
  assertEquals([page.status, texts(drawn(page), 'article b')], [
    200,
    ['To Ada', 'To Bo'],
  ])
  assertEquals((await lettersAt(dir, mint())).status, 404)
})

test('recorded pages and sessions are listed, and a session opens on its player', async () => {
  let session = mint(), view = mint()
  let rows = {
    query: () => [{
      entity: { eid: mint() },
      replay: {
        session,
        view,
        path: '/pricing',
        at: '2026-12-01T10:00:00.000Z',
        until: '2026-12-01T10:00:30.000Z',
        width: 1200,
        height: 800,
        depth: 0.5,
      },
    }],
  }
  let none = new URLSearchParams()
  let list = drawn(await replaysAt(rows, '', none))
  assertEquals(texts(list, '.Rows_Name')[0], '/pricing')
  assertEquals(!!list.querySelector(`a[href$="/replays/${session}"]`), true)
  let page = await replaysAt(rows, session, none)
  assertEquals(
    drawn(page).querySelector('[data-replay-player]')
      ?.getAttribute('data-replay-events'),
    `/admin/replays/events?session=${session}`,
  )
  assertEquals(
    (await replaysAt({ query: () => [] }, session, none)).status,
    404,
  )
  let objects = {
    list: () => Promise.resolve([]),
    read: () => Promise.resolve(null),
  } as unknown as Parameters<typeof replayEvents>[0]['objects']
  assertEquals(await replayEvents({ rows, objects }, none), null)
  let events = await replayEvents(
    { rows, objects },
    new URLSearchParams({ session }),
  )
  assertEquals(await events!.json(), [])
})
