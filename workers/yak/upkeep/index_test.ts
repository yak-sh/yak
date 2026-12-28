// The directory, yak-upkeep and the kernel's `Upkeep`, each reached only as its
// binding reaches it: what a directory write owes once an owner leaves a seat.
import { line, parse } from '@yaks/query'
import { cleanup, equal, test, until } from '@yaks/testing'
import { SEATED } from '../build-door.ts'
import { appStore, stamp } from '../directory.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import type { Env } from '../env.ts'
import { endpoint, fresh, recording, seed, signIn } from '../probe.ts'
import { letters } from '../../../packages/cloudflare-mail/testing.ts'
import { sfu } from '../../../packages/rtc/testing.ts'
import { relayDoor } from '../relay-door.ts'
import { graphOver } from '@yaks/store/store-graph'
import { meta } from '../speaks.ts'
import {
  appUpkeep,
  backups,
  kills,
  pages,
  seats,
  trash,
  upkeep,
} from '../upkeep.ts'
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
  Object.assign(env, { STRIPE_KEY: 'sk_test' })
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
  let door = relayDoor(env)
  let rooms = new Map<string, Room>()
  let bound = {
    STORE: env.STORE,
    ERRORS: env.ERRORS,
    UPKEEP: {
      ...upkeep(env),
      ...trash(env),
      ...kills(env),
      ...backups(env),
      ...pages(env),
      ...asked,
      ...forApps,
      ...door,
      effectFor: (...said: Parameters<typeof door.effectFor>) => {
        did.push([said[1], said[0].app, said[0].store])
        return door.effectFor(...said)
      },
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

test("yak-upkeep registers a visitor's writes and closes a lapsed call", async () => {
  let cf = endpoint(sfu().fetch)
  cleanup(() => cf.stop())
  Object.assign(env, {
    REALTIME_APP: 'app',
    REALTIME_TOKEN: 'a-token',
    REALTIME_API: cf.url,
  })
  let slug = `calls${crypto.randomUUID().slice(0, 6)}`
  let them = await seed(k, [{ slug, apps: ['club'] }])
  let app = them.eids[`${slug}/club`]
  let space = (await k.dir.at(them.eids[slug]))!
  let club = metaOf(
    appStore(env.STORE, space, (await k.dir.app(space, 'club'))!, env),
    KERNEL,
  )
  // A signed-out browser is known by its instrument, never a person.
  await club.apply([
    { entity: { eid: crypto.randomUUID() }, doc: { title: 'A guest' } },
  ], { ...KERNEL, 'x-yak-via': crypto.randomUUID() })
  await until(() => did.some((d) => d[0] == 'registered' && d[1] == app), {
    label: 'the visitor registered',
    timeout: 5_000,
  })

  let opened = await fetch(`${cf.url}/apps/app/sessions/new`, {
    method: 'POST',
    body: '{}',
  })
  let { sessionId } = await opened.json()
  let lease = crypto.randomUUID()
  await club.apply([{
    entity: { eid: lease },
    sfu: { session: sessionId, key: 'a hash' },
    wake: { at: new Date(Date.now() - 1000).toISOString() },
  }])
  await until(async () => {
    await k.settled()
    return !(await club.query('.sfu', { trusted: true, live: true })).length
  }, { label: 'the lease dropped', timeout: 5_000 })
  equal(
    did.filter((d) =>
      d[0] == 'closed' && (d[1] as { entity: { eid: string } }).entity.eid ==
        lease
    ).length,
    1,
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
  let mine = () => did.filter((d) => d[1] == eid)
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
  // Its upload is read in its own store, and nothing is told of it.
  equal(
    mine().slice(before).filter((d) =>
      d[0] != 'metadata_extract' || d[2] != app.store
    ),
    [],
  )
})

test("yak-upkeep has the kernel read an app's uploads, hear its recordings and ask its decisions", async () => {
  let slug = `relay${crypto.randomUUID().slice(0, 6)}`
  let them = await seed(k, [{ slug, apps: ['club'] }])
  let eid = them.eids[`${slug}/club`]
  let space = (await k.dir.at(them.eids[slug]))!
  let club = metaOf(
    appStore(env.STORE, space, (await k.dir.app(space, 'club'))!, env),
    KERNEL,
  )
  let sent = await k.at(`${slug}.yaks.app`, '/club/api/blob', {
    method: 'POST',
    headers: {
      cookie: them.cookie,
      'content-type': 'text/plain',
      'x-yak-name': 'minutes.txt',
    },
    body: 'The fire engine costs 500 dollars.',
  })
  equal(sent.status, 200)
  await sent.body?.cancel()
  let [file] = await club.query('.attachment&*', { trusted: true, live: true })
  await club.apply([
    {
      entity: file.entity,
      hearing: { at: new Date().toISOString() },
    },
    {
      entity: { eid: crypto.randomUUID() },
      decision: { question: 'Buy the engine?' },
    },
  ])
  let names = [
    'decision_ask',
    'document_extract',
    'metadata_extract',
    'speech_hear',
  ]
  await until(
    async () =>
      !(await club.query(line`.effect.handler=${names}`, {
        trusted: true,
        live: true,
      })).length,
    { label: 'the relayed runs settled', timeout: 8_000 },
  )
  equal(
    [...new Set(did.filter((d) => d[1] == eid).map((d) => String(d[0])))]
      .filter((name) => names.includes(name)).sort(),
    names,
  )
  equal(
    (await club.query('.metadata', { trusted: true, live: true })).length,
    1,
  )
  equal(
    (await club.query('.document_text', { trusted: true, live: true })).length,
    1,
  )
})

test('yak-upkeep has the kernel refund a sale, once', async () => {
  let slug = `refund${crypto.randomUUID().slice(0, 6)}`
  let them = await seed(k, [{ slug, apps: ['club'] }])
  let space = (await k.dir.at(them.eids[slug]))!
  let club = metaOf(
    appStore(env.STORE, space, (await k.dir.app(space, 'club'))!, env),
    KERNEL,
  )
  let made: { on: string | null; key: string | null; fields: unknown }[] = []
  let fetched = globalThis.fetch
  globalThis.fetch = async (to, init) => {
    let request = new Request(to, init)
    if (new URL(request.url).host != 'api.stripe.com') return fetched(request)
    if (request.method == 'GET') {
      return Response.json({ data: [], has_more: false })
    }
    let sent = Object.fromEntries(new URLSearchParams(await request.text()))
    made.push({
      on: request.headers.get('stripe-account'),
      key: request.headers.get('idempotency-key'),
      fields: [sent.payment_intent, sent.amount, sent['metadata[request]']],
    })
    return Response.json({
      id: 're_1',
      payment_intent: sent.payment_intent,
      amount: Number(sent.amount),
      status: 'succeeded',
    })
  }
  let order = crypto.randomUUID(), request = crypto.randomUUID()
  try {
    await club.apply([{
      entity: { eid: order },
      order: {
        intent: 'pi_1',
        account: 'acct_1',
        total_cents: 2700,
        fee_cents: 67,
        status: 'paid',
      },
    }])
    await club.apply([{
      entity: { eid: request },
      refund_request: { order, amount: 500, reason: '' },
    }])
    let row = async () =>
      (await club.query(line`.entity.eid=${request}&*`, {
        trusted: true,
        live: true,
      }))[0]
    await until(async () => (await row()).completed, {
      label: 'the refund recorded',
      timeout: 8_000,
    })
    // Asked again once made, it asks the provider nothing.
    await club.apply([{
      entity: { eid: request },
      refund_retry: { at: new Date().toISOString() },
    }])
    await until(
      async () =>
        !(await club.query('.effect.handler=refund_sale', {
          trusted: true,
          live: true,
        })).length,
      { label: 'the runs settled', timeout: 8_000 },
    )
  } finally {
    globalThis.fetch = fetched
  }
  equal(made, [{
    on: 'acct_1',
    key: request,
    fields: ['pi_1', '500', request],
  }])
  equal(did.filter((d) => d[0] == 'refund_sale').length, 2)
})

test("a relayed write keeps its signer and its depths, under its run's claim", async () => {
  let slug = `claim${crypto.randomUUID().slice(0, 6)}`
  let them = await seed(k, [{ slug, apps: ['club'] }])
  let eid = them.eids[`${slug}/club`]
  let space = (await k.dir.at(them.eids[slug]))!
  let app = (await k.dir.app(space, 'club'))!
  let club = metaOf(appStore(env.STORE, space, app, env), KERNEL)
  let { land } = graphOver(club)
  // A run as a worker holds it, `generation` effect writes deep.
  let held = async (generation: number) => {
    let run = crypto.randomUUID(), token = crypto.randomUUID()
    let target = crypto.randomUUID()
    await club.apply([
      { entity: { eid: target }, doc: { title: 'Target' } },
      {
        entity: { eid: run },
        effect: {
          handler: 'form_held',
          kind: 'created',
          comp: 'form',
          target,
          state: 'pending',
          at: new Date().toISOString(),
          attempts: 1,
          generation,
          lease_owner: crypto.randomUUID(),
          lease_token: token,
          lease_expiry: new Date(Date.now() + 60_000).toISOString(),
        },
      },
    ])
    return { run, token }
  }
  let form = (title: string) => ({
    entity: { eid: crypto.randomUUID() },
    form: {},
    doc: { title },
    $actor: { by: ada.person },
  })
  let told = () => did.filter((d) => d[0] == 'formed' && d[1] == eid).length

  // Past the store's depth, a write sets off nothing more.
  let deep = form('Deep')
  await land!(await held(3), [deep])
  await k.settled()
  equal(told(), 0)
  let [row] = await club.query(line`.entity.eid=${deep.entity.eid}&*`, {
    trusted: true,
    live: true,
  })
  equal((row.created as { by?: string }).by, ada.person)
  await land!(await held(0), [form('Shallow')])
  await until(told, { label: 'the form told of', timeout: 5_000 })

  // A chain of steps is counted through the door.
  await club.apply([{
    entity: { eid: crypto.randomUUID() },
    step: {
      match: '$o .doc.title=Again',
      write: [{ entity: { eid: '$n' }, doc: { title: 'Next' } }],
      when: 'commit',
    },
  }])
  let refused = async (work: Promise<unknown>) =>
    await work.then(() => '', (e: Error) => `${e.name}: ${e.message}`)
  let looped = await refused(land!(await held(0), [{
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'Again' },
    $step: '32',
  }]))
  equal(/in a chain after a commit/.test(looped), true, looped)

  // A write's options cross with it: one whose condition fails writes nothing.
  let kept = form('Kept')
  let below = (count: number) => ({
    query: parse(`.entity.eid=${deep.entity.eid}`),
    count,
  })
  equal(await land!(await held(3), [kept], { below: below(1) }), [])
  equal((await land!(await held(3), [kept], { below: below(2) })).length, 1)

  let lost = { ...await held(0), token: crypto.randomUUID() }
  let late = await refused(land!(lost, [form('Late')]))
  equal(late.startsWith('Stale'), true, late)
  equal(
    await club.query('.form&.doc.title=Late', { trusted: true, live: true }),
    [],
  )
})
