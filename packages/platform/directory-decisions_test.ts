import { equal, test } from '@yaks/testing'
import { decisions } from './directory-decisions.ts'

// `ana` holds one seat, in `ada`, as `role`; nothing else is stored.
let holding = (role: 'owner' | 'editor') =>
  decisions(() => [], undefined, () => [
    { entity: { eid: 'seat' }, member: { space: 's', person: 'ana', role } },
    { entity: { eid: 's' }, space: { slug: 'ada' } },
  ])
let ana = { entity: { eid: 'ana' }, person: {} }

test('someone who only belongs to a space is made one of their own', async () => {
  let made = await holding('editor').owning('ana', 'ana', ana)
  let space = made.find((b) => b.space)!
  equal(made.find((b) => b.member)!.member, {
    space: space.entity.eid,
    person: 'ana',
    role: 'owner',
    own: true,
  })
})

test('someone who owns a space is made no other', async () => {
  equal(await holding('owner').owning('ana', 'ana', ana), [])
})
