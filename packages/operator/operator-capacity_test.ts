import { equal, test } from '@yaks/testing'
import type { Wait } from '@yaks/session'
import { capacityStatus } from './operator-capacity.ts'

let wait = (session: string, lane: string, reason: string): Wait => ({
  session,
  lane,
  reason,
  at: 0,
  seen: 0,
  urgency: 1,
})

test('a capacity wait says why and where it sits in its own queue', () => {
  let waits = [
    wait('front', 'strong code', 'No subscription is under pace'),
    wait('other-lane', 'machine room', 'Waiting for machine room'),
    wait('mine', 'strong code', 'No subscription is under pace'),
    wait('last', 'strong code', 'No subscription is under pace'),
  ]
  equal(capacityStatus('mine', waits), {
    session: 'mine',
    lane: 'strong code',
    reason: 'No subscription is under pace',
    position: 2,
    total: 3,
    text:
      'Waiting for capacity: No subscription is under pace. Queue position 2 of 3 in the strong code queue.',
  })
})

test('a session absent from the active queue has no capacity status', () => {
  equal(
    capacityStatus('missing', [wait('other', 'strong code', 'full')]),
    undefined,
  )
})

test('a reason already ending in punctuation is drawn as written', () => {
  equal(
    capacityStatus('mine', [wait('mine', 'code', 'No plan has room.')])?.text,
    'Waiting for capacity: No plan has room. Queue position 1 of 1 in the code queue.',
  )
})
