import type { CallError } from '@yaks/tools/errors'
import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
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

let help = { eid: mint(), slug: 'help' }

test('a space is read by its id as by its name', async () => {
  let byId = {
    ...dir,
    page: (slug: string) =>
      Promise.resolve(slug == 'help' ? { space: help, role: 'viewer' } : {}),
    at: () => Promise.resolve(help),
    space: (slug: string) => Promise.resolve(slug == 'help' ? help : null),
    role: () => Promise.resolve('viewer'),
  } as unknown as Admitting['dir']
  let { space } = await inSpace({ person: 'ada', dir: byId }, {
    space: help.eid,
  })
  equal(space, help)
})

test("a member's own call reads the directory once", async () => {
  let asked: string[] = []
  let one = new Proxy({} as Admitting['dir'], {
    get: (_, name) => () => {
      asked.push(String(name))
      return Promise.resolve({ space: help, role: 'editor' })
    },
  })
  await inSpace({ person: 'ada', dir: one }, { space: 'help' }, true)
  equal(asked, ['page'])
})

test('a refusal in a space names the spaces the caller can use instead', async () => {
  let seats = ['first', 'second', 'home'].map((slug) => ({
    space: { slug },
    own: slug == 'home',
  }))
  let mine = {
    ...dir,
    seats: () => Promise.resolve(seats),
  } as unknown as Admitting['dir']
  let error = await assertRejects(
    () => inSpace({ person: 'stranger', dir: mine }, { space: 'help' }),
    Error,
  )
  ok(
    (error as CallError).detail?.includes(
      'Your spaces are first, home, second.',
    ),
  )
})

test('a call that names no space is refused when two could be meant', async () => {
  let spaces = ['jeff', 'work'].map((slug) => ({ eid: slug, slug }))
  let two = {
    ...dir,
    narrowedTo: () => Promise.resolve(null),
    seats: () => Promise.resolve(spaces.map((space) => ({ space }))),
    holding: () => Promise.resolve({ holding: spaces }),
  } as unknown as Admitting['dir']
  let ctx = { person: 'ada', dir: two }
  let { inApp } = admissionOf<Admitting>({} as never)
  await assertRejects(() => inSpace(ctx, {}), Error, 'name one of jeff, work')
  await assertRejects(
    () => inApp(ctx, { app: 'garden' }),
    Error,
    'name one of jeff, work — each has an app garden',
  )
})
