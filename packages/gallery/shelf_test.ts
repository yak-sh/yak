import { equal, test } from '@yaks/testing'
import { listable } from './shelf.ts'

let offer = (eid: string, space: string, at: string, of?: string) => ({
  space: { eid: space },
  app: {
    eid,
    published: { name: eid, version: 1, at, about: '' },
    installed: of ? { of, version: 1, sandboxed: null } : null,
  },
})

test('an owner re-offering their own copy lists it once', async () => {
  let origin = offer('box', 'box-space', '2026-09-22')
  let copy = offer('box-demo', 'demo-space', '2026-09-28', 'box')
  let other = offer('other', 'other-space', '2026-09-30')
  let theirs = offer('other-copy', 'ann-space', '2026-10-01', 'other')
  let asked: string[] = []
  let owners = (s: { eid: string }) => {
    asked.push(s.eid)
    return Promise.resolve(s.eid == 'ann-space' ? ['ann'] : ['jeff'])
  }
  let listed = await listable([origin, copy, other, theirs], owners)
  // Somebody else's copy never hides the app it came from.
  equal(listed.map((o) => o.app.eid), ['box-demo', 'other', 'other-copy'])
  // Only the spaces of a copy and its origin are asked who owns them.
  equal(asked.sort(), ['ann-space', 'box-space', 'demo-space', 'other-space'])
})
