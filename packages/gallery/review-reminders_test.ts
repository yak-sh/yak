// A request nobody answered comes back to whoever reviews it.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { subjects } from '@yaks/mail/work'
import { remind, type Reminding } from './review-reminders.ts'

let asked = '2026-12-02T13:00:00.000Z'
let offer = (slug: string, space: string, gallery: object | null) => ({
  space: { eid: space, slug: space, title: '' },
  app: {
    eid: slug,
    slug,
    title: slug,
    space,
    gallery,
    published: { name: slug, version: 2, at: asked, about: '' },
  },
})
let waiting = { askedAt: asked, listedAt: '' }
let code = { verdict: 'reject', findings: 'Sends rows to a stranger.' }
let offers = [
  offer('ours', 'staff', waiting),
  offer('unread', 'ann', waiting),
  offer('read', 'ann', { ...waiting, version: 2, code }),
  offer('listed', 'ann', { ...waiting, listedAt: asked }),
  offer('never', 'ann', null),
]
// The letters written by each day looked at, over one store.
let sentOn = async (days: string[]) => {
  let had = new Set<string>(), sent: Bundle[][] = []
  for (let day of days) {
    let rows: Bundle[] = []
    await remind({
      env: { SESSION_SECRET: 'a-secret' },
      directory: {
        offers: () => Promise.resolve(offers),
        skillOffers: () => Promise.resolve([]),
        platform: () => Promise.resolve({ eid: 'meta' }),
        owners: ({ eid }: { eid: string }) =>
          Promise.resolve([eid == 'ann' ? 'ann' : 'jeff']),
      } as unknown as Reminding['directory'],
      written: (eids) =>
        Promise.resolve(new Set(eids.filter((e) => had.has(e)))),
      apply: (more) => Promise.resolve(void rows.push(...more)),
      now: Date.parse(day),
    })
    let letters = rows.filter((r) => r.mail)
    for (let l of letters) had.add(l.entity.eid)
    sent.push(letters)
  }
  return sent
}
let [early, first, again, later] = await sentOn([
  '2026-12-05T00:00:00Z',
  '2026-12-10T00:00:00Z',
  '2026-12-11T00:00:00Z',
  '2026-12-17T00:00:00Z',
])
let doc = (l: Bundle) => l.doc as { title: string; body: string }

test('each waiting request is sent again once a week, and nothing else is', () => {
  equal([early, first, again, later].map((s) => s.length), [0, 3, 0, 3])
})

test('an unread release goes to the agents and the rest to the owner', () => {
  equal(first.map((l) => doc(l).title), [
    'Gallery: ours?',
    'Code review: unread for the gallery',
    'Gallery: read?',
  ])
  equal(doc(first[2]).body.includes(code.findings), true)
  equal(
    doc(first[1]).body.trimEnd().split('\n').at(-1),
    `Gallery submission: ann/unread unread ${asked} v2`,
  )
})

test('a later letter names the same matter, so it joins the open task', () => {
  let about = (s: Bundle[]) => s.map((l) => subjects(doc(l).body))
  equal(about(later), about(first))
  equal(new Set(about(first).flat()).size, 3)
})
