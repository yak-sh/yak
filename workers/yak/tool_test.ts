/// <reference lib="deno.ns" />
// A refusal is not an incident (tool.ts `refuse`): the runner records a
// `CallError` as `error{code}` and mails nothing, and anything else a tool
// throws is a defect it reports.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { CallError } from '@yaks/tools'
import { apart, type Ctx, noApp, ownSpace, seatIn } from './tool.ts'
import { rejected } from '@yaks/tools/arguments'
import type { Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { narrowed } from '@yaks/identity/grants'

test("a door's 4xx is a refusal with its code, and a 5xx a defect", () => {
  let code = (status: number) => {
    let e = rejected(status, 'no')
    return e instanceof CallError ? e.code : null
  }
  assertEquals(
    [400, 403, 404, 409, 413, 422, 429, 500, 503].map(code),
    [
      'arguments',
      'access',
      'missing',
      'conflict',
      'limit',
      'arguments',
      'limit',
      null,
      null,
    ],
  )
  assert(rejected(500, 'no') instanceof Error)
})

// The space a call means when it names none (tool.ts `ownSpace`): the one
// holding the app, else an Operator's own, else the person's own one.
test('a call naming no space means the app’s, the Operator’s, the person’s own', async () => {
  let [jeff, work, other] = ['jeff', 'work', 'other'].map((slug) => ({
    eid: `e-${slug}`,
    slug,
  })) as unknown as Space[]
  let all = [jeff, work, other]
  let mine = (owned: Space[], own?: Space) =>
    ({
      at: (eid: string) => Promise.resolve(all.find((s) => s.eid == eid)),
      space: (slug: string) => Promise.resolve(all.find((s) => s.slug == slug)),
      spaces: (_: string, role?: string) => Promise.resolve(role ? owned : all),
      seats: (_: string, role?: string) =>
        Promise.resolve(
          (role ? owned : all).map((space) => ({
            space,
            role: 'owner',
            own: space == own,
          })),
        ),
      app: (space: Space, slug: string) =>
        Promise.resolve(space == other && slug == 'garden' ? {} : null),
      narrowedTo: () => Promise.resolve(null),
    }) as unknown as Directory
  let reach = (space: Space) => ({
    eid: `r-${space.slug}`,
    space,
    role: 'editor' as const,
  })
  let operator = narrowed(mine([jeff, work]), 'jeff', 'e-jeff', false, [
    reach(work),
    reach(other),
  ])
  let means = (dir: Directory, app?: string) =>
    ownSpace({ dir, person: 'p' } as unknown as Ctx, app).then(
      (s) => s.slug,
      (e) => e.message,
    )
  assertEquals(
    await Promise.all([
      means(operator),
      means(operator, 'garden'),
      means(operator, 'nope'),
      means(mine([jeff, work])),
      means(mine([jeff, work], work)),
      means(mine([work])),
      means(mine([jeff, work]), 'garden'),
    ]),
    [
      'jeff',
      'other',
      'jeff',
      'space: name one of jeff, work — you own several spaces, so a call ' +
      'that names no space has no one space to mean. Send space: ' +
      '"jeff" or another of them; naming the app alone is enough where only ' +
      'one of them holds it.',
      'work',
      'work',
      'other',
    ],
  )
})

// A space named wrong is often a guess at the caller's own, so its refusal
// names theirs; one that moved is the space it moved to (tool.ts `named`).
test('a space that is not there is refused with the spaces the caller has', async () => {
  let spaces = ['peterson', 'nottawatownship'].map((slug) => ({
    eid: `e-${slug}`,
    slug,
  })) as unknown as Space[]
  let dir = (seated: Space[]) =>
    ({
      space: () => Promise.resolve(null),
      formerly: (slug: string) =>
        Promise.resolve(slug == 'old' ? spaces[0] : null),
      seats: () => Promise.resolve(seated.map((space) => ({ space }))),
      role: () => Promise.resolve('owner'),
      spaceRoom: () =>
        Promise.resolve({ held: [], allowed: 1, canCreate: true }),
    }) as unknown as Directory
  let said = (d: Directory, slug: string) =>
    seatIn({ dir: d, person: 'p' } as unknown as Ctx, slug).then(
      ([seat]) => seat.space.slug,
      (e) => e.message,
    )
  assertEquals(
    await Promise.all([
      said(dir(spaces), 'nottawa'),
      said(dir([]), 'nottawa'),
      said(dir(spaces), 'nottawatownship'),
      said(dir(spaces), 'old'),
      said(dir(spaces), 'garden'),
    ]),
    [
      'no space nottawa. Your spaces are nottawatownship, peterson. Retry with space: "nottawatownship", or call app_list() with no arguments to see every app in them. To make nottawa, call space_new {"slug":"nottawa","title":"<its name>"}.',
      'no space nottawa. You are a member of no space yet. Call app_list() to open your own space, sign up at https://yaks.app, or accept an invitation to someone\'s space. To make nottawa, call space_new {"slug":"nottawa","title":"<its name>"}.',
      'this connection cannot open nottawatownship — app_list() lists the spaces it can open. Reconnect with an account or session that can open the requested space.',
      'peterson',
      'no space garden. Your spaces are nottawatownship, peterson. None is named like garden; call app_list() with no arguments to see every app in them. To make garden, call space_new {"slug":"garden","title":"<its name>"}.',
    ],
  )
})

// conversation_projects lists spaces by id, so a call may name one that way;
// the id is read as its slug, so a directory that hides the space still does.
test('a space named by its id is the space with that id', async () => {
  let id = '0b2f6c1e-1d4a-4c8e-9f3a-5e6d7c8b9a01'
  let peterson = { eid: id, slug: 'peterson' } as unknown as Space
  let dir = (shown: string[]) =>
    ({
      at: (eid: string) => Promise.resolve(eid == id ? peterson : null),
      space: (slug: string) =>
        Promise.resolve(shown.includes(slug) ? peterson : null),
      formerly: () => Promise.resolve(null),
      seats: () => Promise.resolve([]),
      role: () => Promise.resolve('owner'),
    }) as unknown as Directory
  let seat = (d: Directory) =>
    seatIn({ dir: d, person: 'p' } as unknown as Ctx, id).then(
      ([s]) => s.space.slug,
      (e) => e.message,
    )
  assertEquals(await Promise.all([seat(dir(['peterson'])), seat(dir([]))]), [
    'peterson',
    `no space ${id}. You are a member of no space yet. Call app_list() to open your own space, sign up at https://yaks.app, or accept an invitation to someone's space.`,
  ])
})

// An app named with its space, as its address reads, names both.
test('an app named <space>/<app> names its space and the app', () => {
  let said = (args: Record<string, unknown>) => {
    try {
      apart(args)
      return args
    } catch (e) {
      return (e as Error).message
    }
  }
  assertEquals(
    [
      { app: 'jeff/hollow-dice' },
      { app: 'jeff/hollow-dice', space: 'jeff' },
      { app: 'jeff/hollow-dice', space: 'work' },
      { app: 'hollow-dice' },
      { app: '/hollow-dice' },
    ].map(said),
    [
      { app: 'hollow-dice', space: 'jeff' },
      { app: 'hollow-dice', space: 'jeff' },
      'app jeff/hollow-dice names space jeff, and space names work',
      { app: 'hollow-dice' },
      { app: '/hollow-dice' },
    ],
  )
})

test("a missing app names the space's closest few apps and counts the rest", async () => {
  let space = { eid: 's', slug: 'checks' } as Space
  let apps = Array.from({ length: 12 }, (_, i) => ({
    eid: `a${i}`,
    space: 's',
    slug: i ? `probe-${i}` : 'notes',
    slugs: [],
  })) as unknown as App[]
  let ctx = { dir: {}, person: 'p' } as unknown as Ctx
  let said = (await noApp(ctx, space, 'note', apps, true)).detail ?? ''
  assert(said.includes('Active apps (closest first): notes, probe-1,'), said)
  assert(said.includes(', and 4 more. Retry with {"app":"checks/notes"}'), said)
})

// A read that names a space as its app (in=checks, checks/checks) is told
// the space is one, and the reads that work, never a name-alike app's.
test('a read naming a space as its app says it is a space and how to read it', async () => {
  let space = { eid: 's', slug: 'checks' } as Space
  let apps = [{
    eid: 'a',
    space: 's',
    slug: 'packcheck',
    slugs: [],
  }] as unknown as App[]
  let reach = [{ space: { eid: 't', slug: 'work' }, app: { slug: 'notes' } }]
  let ctx = { dir: { reachable: () => reach }, person: 'p' } as unknown as Ctx
  let said = async (slug: string) =>
    (await noApp(ctx, space, slug, apps)).detail ?? ''
  let own = (slug: string) =>
    " The Operator's own store is no app: the Operator reads and writes it " +
    "with self: true, and the platform's admin with yak admin query|apply " +
    `${slug} --operator.`
  let isSpace = (slug: string) =>
    ` ${slug} is a space, not an app: app and in= each name one app, as <space>/<app>. Leave them out to read every app you can reach, or name one app app_list(space: '${slug}') lists.`
  assertEquals(
    await Promise.all(['checks', 'work', 'packchek'].map(said)).then((all) =>
      all.map((s) => s.split(" app_list(space: 'checks') lists active")[0])
    ),
    [
      `no app checks in checks.${
        isSpace('checks')
      } Active apps (closest first): packcheck.${own('checks')}`,
      `no app work in checks.${
        isSpace('work')
      } Active apps (closest first): packcheck.${own('work')}`,
      'no app packchek in checks. Active apps (closest first): packcheck. Retry with {"app":"checks/packcheck"} if that is the app you meant.',
    ],
  )
})

test('a miss by a tool that reads the trash names what is in it', async () => {
  let space = { eid: 's', slug: 'checks' } as Space
  let apps = [{ eid: 'e1', space: 's', slug: 'give', slugs: [], trashed: 'x' }]
  let ctx = { dir: {}, person: 'p' } as unknown as Ctx
  let miss = await noApp(ctx, space, 'D-1', apps as unknown as App[], true)
  assert(miss.detail?.includes('In the trash: give (eid e1).'), miss.detail)
})

test('missing app advice carries command references without rewriting app names', async () => {
  let space = { eid: 's', slug: 'checks' } as Space
  let ctx = { dir: { reachable: () => [] }, person: 'p' } as unknown as Ctx
  let error = await noApp(ctx, space, 'app-list', [], false, {
    write: true,
    create: true,
  })
  let { renderCommands } = await import('@yaks/tools/errors')
  let rendered = renderCommands(
    error.message,
    error.commands,
    (ref) => `yak ${ref.name.replaceAll('_', ' ')}`,
  )
  assert(rendered.includes('no app app-list in checks'), rendered)
  for (
    let name of [
      'yak app new',
      'yak app files',
      'yak app deploy',
      'yak app list',
      'yak store inspect',
      'yak store writes',
    ]
  ) {
    assert(rendered.includes(name), rendered)
  }
})
