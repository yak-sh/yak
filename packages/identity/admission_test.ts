import { equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { admissionOf, type Admitting } from './admission.ts'

// A directory holding one space nobody here has a seat in, and the meta space
// `admin` owns.
let dir = {
  page: () => Promise.resolve({ space: { eid: 'space', slug: 'help' } }),
  role: () => Promise.resolve(null),
  platform: () => Promise.resolve({ eid: 'meta' }),
  sitting: (person: string) =>
    Promise.resolve(new Map(person == 'admin' ? [['meta', 'owner']] : [])),
  seats: () => Promise.resolve([]),
  reachable: () => Promise.resolve([]),
  emailAt: () => Promise.resolve(null),
} as unknown as Admitting['dir']
let { inSpace, owns } = admissionOf<Admitting>({} as never)

test('the platform admin stands as an owner in a space it holds no seat in', async () => {
  let ctx = { person: 'admin', dir }
  let { who } = await inSpace(ctx, { space: 'help' }, true)
  equal([who.role, who.administrative], ['owner', true])
  await owns({ person: 'admin', dir }, { space: 'help' })
})

test('anyone else without a seat is refused there, to read or write', async () => {
  for (let write of [false, true]) {
    await assertRejects(
      () => inSpace({ person: 'stranger', dir }, { space: 'help' }, write),
      Error,
      'not a member of help',
    )
  }
})

// `person` asking about a space where they hold `role`.
let asking = (role: string | null, space: object = {}) => {
  let row = { eid: 's1', slug: 'ada', ...space }
  return {
    person: 'root',
    dir: {
      ...dir,
      space: () => Promise.resolve(row),
      page: () => Promise.resolve({ space: row, role }),
      role: () => Promise.resolve(role),
      sitting: () => Promise.resolve(new Map([['meta', 'owner']])),
    },
  } as unknown as Admitting
}
let { spaceBin } = admissionOf<Admitting>({} as never)

test('the admin standing never reaches space deletion', async () => {
  await assertRejects(
    () => spaceBin(asking(null), { space: 'ada' }),
    Error,
    'not an owner of ada',
  )
})

test('a space in the trash says who can bring it back', async () => {
  let trashed = { trashed: { at: '2000-01-01T00:00:00.000Z' } }
  for (
    let [role, said] of [
      ['editor', 'ask an owner of the space to restore it'],
      ['owner', 'brings it back'],
    ]
  ) {
    await assertRejects(
      () => inSpace(asking(role, trashed), { space: 'ada' }, true),
      Error,
      said,
    )
  }
})
