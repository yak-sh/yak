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
