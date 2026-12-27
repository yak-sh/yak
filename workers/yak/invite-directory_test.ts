import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from '@std/assert'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { accept, acceptLink, placeOf } from '@yaks/member/invite'
import { door, taken } from './invite.ts'
import { shut } from './apps.ts'
import { invitedHere, refusedSaid, waiting } from '@yaks/serving/api-answers'
import { shared } from '@yaks/operator/person-rows'
import { type Offer } from '@yaks/dashboard/page-presentation'
import { invited as invitationPage } from './signin-pages.ts'
import {
  aloud,
  peopleOwned,
  type Person,
  shown,
} from '@yaks/member/space-people'
import {
  type Directory,
  directoryRows,
  type Held,
  type Listing,
} from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { platformVocab } from './vocab.ts'
import { within } from '@yaks/workerd/defects'
import { setImmediate } from 'node:timers'
import { seal } from '@yaks/platform/seal'

let SECRET = 'secret'

// The people and places of the tests below, and a directory that holds
// them: the seams that decide what a friend and an owner are told, without a
// kernel.
let JEFF = 'jeff-eid'
let space = { eid: 'sp', slug: 'jeff', title: 'Jeff' } as Space
let diary = {
  eid: 'ap',
  slug: 'diary',
  title: 'Diary',
  space: 'sp',
  access: 'private',
} as App
let emailOf = (person: string) => `${person}@x.test`

// Her letter's link, sealed once.
let link = await acceptLink(SECRET, { invite: 'inv', to: 'ap' }, {})
let sealedIn = new URL(link).searchParams.get('t')!
let env = {} as Env

// ana is invited to the diary and has not accepted; bo was never invited.
let invited = (removed: string[] = []) => {
  let invites = new Map([['ap/ana', { eid: 'inv', role: 'editor' }]])
  let applied: unknown[] = [], stamped: Bundle[] = []
  let dir = {
    invite: (to: string, person: string) =>
      Promise.resolve(invites.get(`${to}/${person}`) ?? null),
    appInvites: (to: string, person: string) => {
      let found = invites.get(`${to}/${person}`)
      return Promise.resolve(found ? [found] : [])
    },
    invitation: (eid: string) =>
      Promise.resolve(
        eid == 'inv'
          ? { eid, to: 'ap', person: 'ana', role: 'editor', by: JEFF }
          : null,
      ),
    appAt: (eid: string) =>
      Promise.resolve(eid == 'ap' ? { space, app: diary } : null),
    at: () => Promise.resolve(null),
    emailAt: (person: string) => Promise.resolve(emailOf(person)),
    nameAt: () => Promise.resolve('Jeff'),
    personAt: (email: string) =>
      Promise.resolve(removed.includes(email) ? null : email.split('@')[0]),
    removedAddresses: () => Promise.resolve(removed),
    grant: () => Promise.resolve(null),
    appGrants: () => Promise.resolve([]),
    apply: (b: unknown) => Promise.resolve(void applied.push(b)),
    // What crediting her to whoever invited her reads and writes
    // (referral.ts `credit`): nobody brought her in yet, and she has built
    // nothing.
    referral: () => Promise.resolve(null),
    built: () => Promise.resolve(false),
    signingUp: () => Promise.resolve(false),
    stamp: (b: { entities: Bundle[] }) =>
      Promise.resolve(void stamped.push(...b.entities)),
  } as unknown as Directory
  let credited = () => stamped.flatMap((b) => b.referral ? [b.referral] : [])
  return { dir, applied, credited }
}

// Her letter's link, opened before she signs in, says who invited her to
// which app, and wears the platform's face rather than the private app's own,
// which is not hers to see yet.
let waitingOn = invited()
let closedTo = invited()
let acceptedBy = invited()
let offer: Offer = {
  email: emailOf('ana'),
  by: 'Jeff',
  see: false,
  space,
  app: { ...diary, open: false },
}
test('an invitation opened before signing in says who invited them to which app', async () => {
  let html = await invitationPage(offer).text()
  assertStringIncludes(html, 'invited you to use Diary.')
  assertStringIncludes(html, 'href="https://jeff.yaks.app/diary/"')
  assertStringIncludes(html, '/connector-512.png')
})

// Refused at the app, she is told her invitation waits; the stranger is told
// whose it is to grant, and sees nothing of the app.
test('a friend who has not accepted is told the invitation waits', async () => {
  let { dir } = waitingOn
  assertStringIncludes(
    await refusedSaid(dir, space, diary, 'ana', 'not_a_writer'),
    'invitation to this app',
  )
  assert(!await waiting(dir, space, diary, 'bo', 'not_a_writer'))
  assert(
    !(await refusedSaid(dir, space, diary, 'bo', 'not_a_writer')).includes(
      'invitation',
    ),
  )
})

test("a private app's page tells an invited friend it waits, and a stranger nothing", async () => {
  let { dir } = closedTo
  let at = (person: string) =>
    shut({} as Env, dir, space, diary, { person, role: null }, '/diary/')
  let page = await at('ana')
  assertEquals(page.status, 403)
  assertStringIncludes(await page.text(), 'Your invitation is waiting')
  assertStringIncludes(
    await (await at('bo')).text(),
    'No apps at this address',
  )
})

test('her click, signed in as her, takes the invitation and writes her grant', async () => {
  let { dir, applied } = acceptedBy
  await accept(dir, { eid: 'inv', person: 'ana', role: 'editor' }, {
    space,
    app: diary,
  })
  assertMatch(JSON.stringify(applied), /"tombstone".*"grant".*"person":"ana"/)
})

let alreadyAccepted = {
  ...acceptedBy.dir,
  invitation: () => Promise.resolve(null),
  grant: () => Promise.resolve({ eid: 'grant', access: 'editor' }),
} as unknown as Directory
test('an accepted invitation redirects its person to the app', async () => {
  let response = await door(
    sealedIn,
    env,
    alreadyAccepted,
    'ana',
    SECRET,
  )
  assertEquals(response.status, 303)
  assertEquals(
    response.headers.get('location'),
    'https://jeff.yaks.app/diary/',
  )
})

let pending = invited()
test('a pending invitation commits access before redirecting while the update is still being delivered', async () => {
  let started = Promise.withResolvers<void>()
  let delivery = Promise.withResolvers<void>()
  let held: Promise<void>[] = []
  let announcements: unknown[] = []
  let reply = within(
    env,
    {},
    () =>
      door(
        sealedIn,
        env,
        pending.dir,
        'ana',
        SECRET,
        async (_env, _space, note) => {
          started.resolve()
          await delivery.promise
          announcements.push(note)
        },
      ),
    undefined,
    { retain: (work) => held.push(work) },
  )
  try {
    await Promise.race([started.promise, reply])
    let response = await Promise.race([
      reply,
      new Promise<null>((done) => setImmediate(() => done(null))),
    ])
    assert(response, 'the redirect is ready while delivery is held')
    assertEquals(response.status, 303)
    assertEquals(
      response.headers.get('location'),
      'https://jeff.yaks.app/diary/',
    )
    assertMatch(
      JSON.stringify(pending.applied),
      /"tombstone".*"grant".*"person":"ana"/,
    )
    assertEquals(announcements.length, 0)
    assert(held.length > 0, 'the delivery is kept past the response')
  } finally {
    delivery.resolve()
    await reply
    await Promise.all(held)
  }
  assertEquals(announcements.length, 1)
})

// A link never lapses: one sealed while links lasted seven days, past them,
// still offers the press, and the press signs her in, accepts and credits
// whoever invited her. Accepted or withdrawn since, it asks a signed-out
// holder to sign in and come back.
let lapsed = await seal('invite', {
  sealed: { invite: 'inv', to: 'ap', exp: Date.now() / 1000 - 60 },
}, SECRET)
let opening = invited(), pressing = invited()
let quiet = () => Promise.resolve()
test("an invitation's link signs its person in however old it is, and credits whoever sent it", async () => {
  let page = await door(lapsed, env, opening.dir, null, SECRET)
  assertStringIncludes(await page.text(), 'action="/invite"')
  assertEquals(await taken(lapsed, env, pressing.dir, SECRET, quiet), {
    person: 'ana',
    link: 'https://jeff.yaks.app/diary/',
    by: JEFF,
  })
  assertEquals(pressing.credited(), [{ invitee: 'ana', inviter: JEFF }])
})

let old = await acceptLink(SECRET, {
  invite: 'inv',
  to: 'ap',
  email: emailOf('ana'),
}, {})
let mailedTo = new URL(old).searchParams.get('t')!
let takenOff = invited([emailOf('ana')])
test('an invitation mailed to an address its person took off signs nobody in', async () => {
  for (let t of [mailedTo, sealedIn]) {
    assertEquals(await taken(t, env, takenOff.dir, SECRET, quiet), null)
    let r = await door(t, env, takenOff.dir, null, SECRET)
    assertEquals(new URL(r.headers.get('location')!).pathname, '/login')
  }
  assertEquals(takenOff.applied, [])
  assert(await taken(mailedTo, env, invited().dir, SECRET, quiet))
})

test('a signed-out holder of an accepted invitation is asked to sign in and comes back', async () => {
  let gone = new URL(
    await acceptLink(SECRET, { invite: 'gone', to: 'ap' }, {}),
  ).searchParams.get('t')!
  let r = await door(gone, env, opening.dir, null, SECRET)
  assertEquals(r.status, 303)
  let to = new URL(r.headers.get('location')!)
  assertEquals(to.pathname, '/login')
  assertEquals(
    new URL(to.searchParams.get('return')!).searchParams.get('t'),
    gone,
  )
})

// The space's roster as the directory holds it: jeff owns it, bo is a member,
// ana a guest of the diary, and cy invited to the space and not in yet.
let row = (
  held: Held['held'],
  person: string,
  role: Held['role'],
  on: string,
  sent: string | null = null,
): Held => ({ eid: `${person}/${on}`, held, on, person, role, sent })
let places = [
  row('seat', JEFF, 'owner', 'sp'),
  row('seat', 'bo', 'editor', 'sp'),
  row('grant', 'ana', 'editor', 'ap'),
  row('invite', 'cy', 'viewer', 'sp', '2026-10-14T09:00:00Z'),
]
let roster = {
  held: places,
  persons: new Map(
    places.map((h) => [h.person, { name: h.person, email: emailOf(h.person) }]),
  ),
} as unknown as Listing
let [bo, ana, cy] = ['bo', 'ana', 'cy'].map(emailOf)
let emails = (them: Person[]) =>
  them.map((p) => shown(p)).map((p) => `${p.email} ${p.role}`)

let ownerSeats = [{ space, role: 'owner' as const }]
let ownedApps = [diary]
let namedRoster = peopleOwned(roster, ownerSeats, ownedApps).get(
  space.eid,
)!
test('the owner and their assistant see who is in and who has not accepted', () => {
  let here = peopleOwned(roster, ownerSeats, ownedApps)
    .get(space.eid)!

  // The words name who has yet to accept, which is what someone may be
  // waiting on, and count the rest; the value names everyone.
  let said = aloud(here, JEFF).join('\n')
  assertStringIncludes(said, `${cy} (viewer of the whole space`)
  assertStringIncludes(said, 'letter sent 2026-10-14')
  assertStringIncludes(said, '2 other people')
  assert(!said.includes(bo) && !said.includes(ana))
  assert(emails(here.members).includes(`${bo} editor`))
  assertEquals(emails(here.invited), [`${cy} viewer`])
  assertEquals(emails(here.apps[0].guests), [`${ana} editor`])
})

test('asked by name, the assistant lists every member and app guest', () => {
  let named = aloud(namedRoster, JEFF, {}, true).join('\n')
  assertStringIncludes(named, `${bo} (editor)`)
  assertStringIncludes(named, `Guests of Diary: ${ana} (editor)`)
})

test('a member is not shown who else is in the space', () => {
  // bo's seat is a member's: the space's people, and who its owner invited,
  // are not his to read, even asking (app_list's `people`).
  let his = peopleOwned(roster, [{ space, role: 'editor' }], [diary])
  assertEquals(his.size, 0)
})

test('a page hears that an invitation waits only for the friend it waits for', async () => {
  // ana is invited to edit the private diary; dee to view the public wall.
  let wall = { ...diary, eid: 'wl', slug: 'wall', access: 'public' } as App
  let invites = new Map([
    ['ap/ana', { eid: 'i1', role: 'editor' as const }],
    ['wl/dee', { eid: 'i2', role: 'viewer' as const }],
  ])
  let dir = {
    invite: (to: string, person: string) =>
      Promise.resolve(invites.get(`${to}/${person}`) ?? null),
  }
  let hears = (
    app: App,
    person: string | null,
    reads: boolean,
    posts = false,
  ) => invitedHere(dir, space, app, person, reads, posts)
  assertEquals(await hears(diary, 'ana', false), true)
  // Nobody signed in, a stranger, and ana once she writes there.
  assertEquals(await hears(diary, null, false), false)
  assertEquals(await hears(diary, 'bo', false), false)
  assertEquals(await hears(diary, 'ana', true, true), false)
  // A viewer's invitation lifts no refusal to write on a page she reads.
  assertEquals(await hears(wall, 'dee', true), false)
})

// The directory itself, in memory: jeff's diary, ana invited to it, and cy
// invited and accepted (invite.ts `accept`), as the letter's click does.
let directoryWith = async () => {
  let vocab = platformVocab()
  let g = graph({ vocab, storage: ram(vocab) })
  let dir = directoryRows({
    query: async (line: string) =>
      (await g.read(whole(line))).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })),
    apply: (b: Bundle[], headers: Record<string, string> = {}) =>
      Promise.resolve(g.apply(b, { trusted: headers['x-yak-kernel'] == '1' })),
  })
  let [owner, invitee, guest] = [
    crypto.randomUUID(),
    crypto.randomUUID(),
    crypto.randomUUID(),
  ]
  await g.apply([
    ...[owner, invitee, guest].map((eid) => ({
      entity: { eid },
      person: {},
      email: { address: `${eid}@x.test` },
    })),
    {
      entity: { eid: 'sp' },
      doc: { title: 'Jeff' },
      space: { slug: 'jeff', store: 'jeff' },
    },
    {
      entity: { eid: 'ap' },
      doc: { title: 'Diary' },
      app: { slug: 'diary', space: 'sp', access: 'private' },
    },
    {
      entity: { eid: 'seat' },
      member: { space: 'sp', person: owner, role: 'owner' },
    },
    ...[invitee, guest].map((person) => ({
      entity: { eid: `inv-${person}` },
      invite: { to: 'ap', person, role: 'editor' },
    })),
  ], { trusted: true })
  let place = (await placeOf(dir, 'ap'))!
  await accept(dir, (await dir.invitation(`inv-${guest}`))!, place)
  let snapshot = async (person: string) => {
    let [seats, granted] = await Promise.all([
      dir.seats(person),
      dir.granted(person),
    ])
    let apps = await dir.apps(seats.map((s) => s.space))
    return {
      seats: () => Promise.resolve(seats),
      granted: () => Promise.resolve(granted),
      apps: () => Promise.resolve(apps),
    } as unknown as Directory
  }
  return {
    waiting: await snapshot(invitee),
    accepted: await snapshot(guest),
    invitee,
    guest,
  }
}
let held = await directoryWith()

test("a friend's dashboard lists a shared app only once they accept", async () => {
  assertEquals(await shared(held.waiting, held.invitee), [])
})

test('a friend who accepted sees the shared app on their dashboard', async () => {
  assertEquals(await shared(held.accepted, held.guest), [
    { eid: 'ap', slug: 'diary', title: 'Diary', space: 'jeff' },
  ])
})
