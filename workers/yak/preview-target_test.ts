// Whom a preview's doors let in (@yaks/release/app-preview `targetOf`): a writer by their
// seat, and the platform's admin as an owner where they hold no seat that
// writes.
import { equal, test } from '@yaks/testing'
import { targetOf } from '@yaks/release/app-preview'

let SPACE = { eid: 's', slug: 'ada' }
let APP = { eid: 'a', slug: 'site' }

// A directory where `person` holds `role` in the space, and the platform's
// meta space is owned by `owner`.
let dir = (role: string | undefined, owner = 'root') =>
  ({
    target: () => Promise.resolve({ space: SPACE, app: APP, role }),
    platform: () => Promise.resolve({ eid: 'meta' }),
    sitting: (person: string) =>
      Promise.resolve(new Map(person == owner ? [['meta', 'owner']] : [])),
  }) as unknown as Parameters<typeof targetOf>[0]

let role = async (person: string, seat?: string) =>
  (await targetOf(dir(seat), 's', person, 'a')).role

test("a preview's person stands at their seat, and the platform's admin as an owner where no seat of theirs writes", async () => {
  equal(await role('ada', 'editor'), 'editor')
  equal(await role('ada', 'viewer'), 'viewer')
  equal(await role('ada'), undefined)
  equal(await role('root'), 'owner')
  equal(await role('root', 'viewer'), 'owner')
  equal(await role('root', 'editor'), 'editor')
})
