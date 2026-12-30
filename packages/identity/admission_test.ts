import type { CallError } from '@yaks/tools/errors'
import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { appStanding } from '@yaks/member/app-authority'
import { assertRejects } from '@std/assert'
import { admissionOf, type Admitting, seatIn } from './admission.ts'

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
  // Reading takes it too, as the admin's connection list does.
  let read = await inSpace({ person: 'admin', dir }, { space: 'help' })
  equal([read.who.role, read.who.administrative], ['owner', true])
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
let { spaceBin, inApp, inAppFiles } = admissionOf<Admitting>({} as never)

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

test('an app in the trash takes no call, and is told how to come back', async () => {
  let gone = { eid: 'a1', space: 's1', slug: 'notes', slugs: [], trashed: {} }
  let ctx = asking('owner')
  ctx.dir.page = () =>
    Promise.resolve({
      space: { eid: 's1', slug: 'ada' },
      role: 'owner',
      app: gone,
      roster: [gone],
    }) as never
  let args = { space: 'ada', app: 'notes' }
  for (
    let door of [
      () => inApp(ctx, args),
      () => inAppFiles(ctx, args, true, false),
    ]
  ) await assertRejects(door, Error, 'ada/notes is in the trash')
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

// `ada` with two private apps, as a caller with `role` in the space and
// `grants` on `menu` reads it.
let ada = { eid: 'ada', slug: 'ada' }
let shelf = ['menu', 'ledger'].map((slug) => ({
  eid: slug,
  slug,
  space: ada.eid,
  access: 'private',
}))
let visiting = (
  person: string,
  role: string | null,
  grants: string[] = [],
  who?: { space: string },
) =>
  ({
    person,
    who,
    dir: {
      ...dir,
      page: (_: string, slug: string | null) =>
        Promise.resolve({
          space: ada,
          app: shelf.find((a) => a.slug == slug),
          role,
          grants: new Map([['menu', grants]]),
          roster: shelf,
        }),
      role: () => Promise.resolve(role),
    },
  }) as unknown as Admitting
let doors = admissionOf<Admitting>(
  {
    store: () => null,
    standing: (
      _c: unknown,
      _s: unknown,
      _a: unknown,
      seat: 'viewer' | null,
      held?: string[],
    ) => Promise.resolve(appStanding(seat, held)),
  } as never,
)
let at = (app: string) => ({ space: 'ada', app })

test('a guest of one app reads and writes its rows, and nothing else in the space', async () => {
  let guest = () => visiting('ana', null, ['editor'])
  let { who } = await doors.inAppRows(guest(), at('menu'), true)
  equal([who.role, who.guest], ['editor', true])
  for (
    let refused of [
      () => doors.inAppRows(guest(), at('ledger')),
      () => doors.inApp(guest(), at('menu')),
      () => doors.inSpace(guest(), { space: 'ada' }),
    ]
  ) await assertRejects(refused, Error, 'not a member of ada')
  await assertRejects(
    () => doors.inAppCode(guest(), at('menu'), true),
    Error,
    'Only a space owner or a full editor',
  )
})

test('a stranger reaches no app of a space, and a viewer writes to none', async () => {
  for (let write of [false, true]) {
    await assertRejects(
      () => doors.inApp(visiting('eve', null), at('menu'), write),
      Error,
      'not a member of ada',
    )
  }
  await assertRejects(
    () => doors.inApp(visiting('vic', 'viewer'), at('menu'), true),
    Error,
    'not a writer of ada',
  )
})

test('a credential for one space opens no other, though its person could', async () => {
  let narrowed = () => visiting('ada', 'owner', [], { space: 'work' })
  for (
    let refused of [
      () => doors.inSpace(narrowed(), { space: 'ada' }),
      () => doors.inApp(narrowed(), at('menu'), true),
    ]
  ) await assertRejects(refused, Error, 'this credential reaches only work')
})

test('the platform admin writes and releases an app in a space it holds no seat in', async () => {
  for (
    let door of [
      () => doors.inApp(visiting('admin', null), at('menu'), true, true),
      () => doors.inAppCode(visiting('admin', null), at('menu'), true),
    ]
  ) {
    let { who } = await door()
    equal([who.role, who.administrative], ['owner', true])
  }
})

// Invited into another's space, or signed in before every person had one.
test('a person who only belongs to a space is given their own when none is named', async () => {
  let theirs = { eid: 'bo', slug: 'bo' }
  let ctx = {
    person: 'bo',
    dir: {
      ...dir,
      narrowedTo: () => Promise.resolve(null),
      seats: (_: string, role?: string) =>
        Promise.resolve(role ? [] : [{ space: ada, role: 'editor' }]),
      own: () => Promise.resolve(theirs),
    },
  } as unknown as Admitting
  equal(await doors.ownSpace(ctx), theirs)
})

// A name no space holds, asked for by a person who holds one free space of
// their own. The refusal says how to make the space while they have room for
// another, and leaves that out at the limit, where space_new would refuse.
let unheld = (canCreate: boolean, slug = 'garden') =>
  seatIn(
    {
      person: 'ada',
      dir: {
        ...dir,
        space: () => Promise.resolve(null),
        formerly: () => Promise.resolve(null),
        seats: () => Promise.resolve([{ space: { slug: 'home' }, own: true }]),
        spaceRoom: () =>
          Promise.resolve({
            held: canCreate ? [] : [{ slug: 'home' }],
            allowed: 1,
            canCreate,
          }),
      },
    } as unknown as Admitting,
    slug,
  ).then(() => '', (error: Error) => error.message)

test('query syntax in a space name is refused as no name at all', async () => {
  let said = await unheld(true, 'help)|(.member.person=ada')
  ok(said.startsWith('space: pass a space slug or eid, not '))
})

test('a name no space holds says how to make it while the caller has room', async () => {
  let said = await unheld(true)
  ok(said.startsWith('no space garden. Your spaces are home.'))
  ok(
    said.endsWith(
      'To make garden, call space_new {"slug":"garden","title":"<its name>"}.',
    ),
  )
})

test('at the limit, the refusal for a name no space holds leaves out space_new', async () => {
  let said = await unheld(false)
  ok(said.startsWith('no space garden. Your spaces are home.'))
  equal(said.includes('space_new'), false)
})
