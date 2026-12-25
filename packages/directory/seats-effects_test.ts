// A seat moving tells its space's Operator, a seat taken away included, whose
// row is gone by the time the run reads it.
import { equal, test } from '@yaks/testing'
import { eventOf } from '../effects/run.ts'
import { ended } from '@yaks/workerd/ended'
import { seating } from './seats-effects.ts'

let told = async (kind: string) => {
  let heard: string[] = []
  let member = { space: 'home', person: 'bea', role: 'editor' }
  let rows: Record<string, unknown> = {
    home: { entity: { eid: 'home' }, space: {}, created: { at: '2026-01-01' } },
    ...kind == 'removed' ? {} : {
      seat: { entity: { eid: 'seat' }, member, created: { at: '2026-02-01' } },
    },
  }
  let { tell_seats } = seating({
    reseated: (space) => ended(() => Promise.resolve(heard.push(space))),
    ownersLeft: () => ended(() => Promise.resolve()),
  }, () => false)
  let event = eventOf('run', {
    kind,
    comp: 'member',
    target: 'seat',
    at: '2026-02-02',
    ...kind == 'removed' ? { before: { member } } : {},
  })
  let tx = { get: (ids: string[]) => ids.flatMap((id) => rows[id] ?? []) }
  // deno-lint-ignore no-explicit-any
  await (tell_seats as any)(event, tx, () => {})
  return heard
}

for (let kind of ['created', 'changed', 'removed']) {
  test(`a seat ${kind} is told to its space's Operator`, async () => {
    equal(await told(kind), ['home'])
  })
}
