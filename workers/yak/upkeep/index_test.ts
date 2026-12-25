// The directory, yak-upkeep and the kernel's `Upkeep`, each reached only as its
// binding reaches it: what a directory write owes once an owner leaves a seat.
import { line } from '@yaks/query'
import { equal, test, until } from '@yaks/testing'
import { SEATED } from '../build-door.ts'
import { appStore, stamp } from '../directory.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import type { Env } from '../env.ts'
import { fresh, letters, recording, seed, signIn } from '../probe.ts'
import { meta } from '../speaks.ts'
import { appUpkeep, kills, pages, seats, trash, upkeep } from '../upkeep.ts'
import worker, { Room } from './index.ts'

type Bound = Parameters<typeof worker.fetch>[1]

let { purged, PURGER } = recording()
let told: string[] = []
let left: string[][] = []
let did: unknown[][] = []
let env!: Env
let k = await fresh({}, (given: Env) => {
  env = given
  env.PURGER = PURGER
  let builder = env.BUILDER!
  env.BUILDER = {
    idFromName: (name: string) => builder.idFromName(name),
    get: (id: never) => {
      let stub = builder.get(id)
      return {
        fetch: (request: Request) => {
          if (new URL(request.url).pathname != SEATED) {
            return stub.fetch(request)
          }
          told.push(String(id))
          return Promise.resolve(new Response(null, { status: 204 }))
        },
      }
    },
  } as unknown as Env['BUILDER']
  let asked = seats(env)
  let forApps = Object.fromEntries(
    Object.entries(appUpkeep(env)).map(([name, run]) => [
      name,
      (...said: unknown[]) => {
        did.push([name, ...said])
        return (run as (...said: unknown[]) => unknown)(...said)
      },
    ]),
  )
  let rooms = new Map<string, Room>()
  let bound = {
    STORE: env.STORE,
    ERRORS: env.ERRORS,
    UPKEEP: {
      ...upkeep(env),
      ...trash(env),
      ...kills(env),
      ...pages(env),
      ...asked,
      ...forApps,
      ownersLeft: (space: string, gone: string[]) => {
        left.push([space, ...gone])
        return asked.ownersLeft(space, gone)
      },
    },
    ROOMS: {
      idFromName: (name: string) => name,
      get: (id: unknown) => {
        let name = String(id), held = rooms.get(name)
        if (held) return held
        let kept = new Map<string, unknown>(), last = Promise.resolve()
        let room: Room = new Room({
          storage: {
            get: <T>(key: string) => Promise.resolve(kept.get(key) as T),
            put: (key, value) => Promise.resolve(void kept.set(key, value)),
            setAlarm: () => {
              last = last.then(() => room.alarm())
              return Promise.resolve()
            },
          },
        }, bound)
        rooms.set(name, room)
        return room
      },
    },
  } as unknown as Bound
  env.UPKEEP = {
    fetch: (request: Request) =>
      worker.fetch(request, bound, { waitUntil: () => {} }),
  } as unknown as Env['UPKEEP']
})

let ada = await signIn(k), bo = await signIn(k)
let [{ space }] = await k.dir.seats(ada.person, 'owner')
let seat = crypto.randomUUID()
let owed = async () => {
  let rows = await Promise.all(
    ['tell_seats', 'revoke_softphones', 'purge_pages', 'erase_mcp_credentials']
      .map((name) => meta(env).query(line`.effect.handler=${name}`)),
  )
  return rows.flat().length
}
let done = async () => {
  await k.settled()
  await until(async () => !await owed(), { timeout: 5_000 })
}
await stamp(env, {
  entities: [{
    entity: { eid: seat },
    member: { space: space.eid, person: bo.person, role: 'owner' },
  }, {
    entity: { eid: crypto.randomUUID() },
    mcp_server: {
      owner: bo.person,
      space: space.eid,
      name: 'Slides',
      url: 'https://slides.test/mcp',
      everyone: true,
    },
  }, {
    entity: { eid: crypto.randomUUID() },
    phone_line: { space: space.eid, number: '2695550123', via: 'none' },
  }],
})
await done()
let before = letters(k, bo.email).length
told.length = left.length = purged.length = 0
await stamp(env, {
  entities: [
    { entity: { eid: seat }, member: { role: 'editor' } },
    { entity: { eid: space.eid }, doc: { title: 'Renamed' } },
  ],
})
await done()

test("yak-upkeep tells a space's Operator that a seat in it moved", () => {
  equal(told.length > 0, true)
})

test("yak-upkeep has a departed owner's softphone sign-ins revoked", async () => {
  equal(left, [[space.eid, seat]])
  equal(await meta(env).query('.softphone_revocation'), [])
})

test('yak-upkeep purges the pages a write changed', () => {
  equal(purged.includes(`space:${space.eid}`), true)
})

test('an owner who shared MCP servers is written to once on leaving', () => {
  equal(
    letters(k, bo.email).slice(before).map((l) =>
      l.subject.startsWith('Your MCP servers are no longer shared in')
    ),
    [true],
  )
})

test("yak-upkeep does what an app's store owes outside itself", async () => {
  let slug = `upkeep${crypto.randomUUID().slice(0, 6)}`
  let them = await seed(k, [{ slug, apps: ['club'] }])
  let app = them.eids[`${slug}/club`]
  let space = (await k.dir.at(them.eids[slug]))!
  let club = metaOf(
    appStore(env.STORE, space, (await k.dir.app(space, 'club'))!, env),
    KERNEL,
  )
  let form = crypto.randomUUID(), gone = crypto.randomUUID()
  let via = crypto.randomUUID(), sha = 'ab'.repeat(32)
  await club.apply([
    { entity: { eid: form }, form: {}, doc: { title: 'Sign up' } },
    { entity: { eid: gone }, doc: { title: 'Old' }, $actor: { via } },
    { entity: { eid: sha }, blob: { bytes: 3 } },
  ])
  await club.apply([
    { entity: { eid: gone }, $delete: true },
    { entity: { eid: sha }, $delete: true },
  ])
  let mine = () => did.filter((d) => d[1] == app)
  await until(
    () =>
      ['formed', 'mourned', 'withdrew'].every((n) =>
        mine().some((d) => d[0] == n)
      ),
    { label: 'the work asked for', timeout: 5_000 },
  )
  await until(async () => (await k.dir.app(space, 'club'))?.forms, {
    label: 'the form marked',
  })
  equal(
    mine().some((d) => d[0] == 'mourned' && (d[2] as string[]).includes(gone)),
    true,
  )
})

test("a preview's rows are never told of as its live app's", async () => {
  let slug = `preview${crypto.randomUUID().slice(0, 6)}`
  let them = await seed(k, [{ slug, apps: ['club'] }])
  let eid = them.eids[`${slug}/club`]
  let space = (await k.dir.at(them.eids[slug]))!
  let app = {
    ...(await k.dir.app(space, 'club'))!,
    store: `preview/${crypto.randomUUID()}`,
    scope: 'store' as const,
  }
  let door = appStore(env.STORE, space, app)
  let expiring = await door('/expires', {
    method: 'POST',
    body: JSON.stringify({ at: Date.now() + 60_000, context: { space, app } }),
  }, KERNEL)
  equal(expiring.ok, true)
  await expiring.body?.cancel()
  let draft = metaOf(door, KERNEL)
  let gone = crypto.randomUUID(), sha = 'cd'.repeat(32)
  let mine = () => did.filter((d) => d[1] == eid).map((d) => d[0])
  await k.settled()
  let before = mine().length
  await draft.apply([
    { entity: { eid: crypto.randomUUID() }, form: {}, doc: { title: 'Join' } },
    { entity: { eid: gone }, doc: { title: 'Old' } },
    { entity: { eid: sha }, blob: { bytes: 3 } },
  ])
  await draft.apply([
    { entity: { eid: gone }, $delete: true },
    { entity: { eid: sha }, $delete: true },
  ])
  let runs = async () =>
    (await draft.query(
      line`.effect.handler=${['form_held', 'notify_deaths', 'delete_upload']}`,
      { trusted: true, live: true },
    )).length
  equal(await runs() > 0, true)
  await until(async () => !await runs(), {
    label: "the preview's runs taken",
    timeout: 5_000,
  })
  equal(mine().slice(before), [])
})
