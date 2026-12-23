import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { test } from '@yaks/testing'
import { CHUNK } from '@yaks/api'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { client, connector, fresh, signIn, txt } from './probe.ts'
import { meta, storeOf } from './speaks.ts'
import { metaOf } from '@yaks/platform/meta'
import { line } from '@yaks/query'
import { GRANT } from '@yaks/platform/routes'
import { SELF } from '@yaks/platform/app-worker-shim'
import {
  adopt,
  crowded,
  KEPT,
  lapsed,
  storeCookie,
  STORES,
  unadopt,
  visitOf,
  visits,
} from '@yaks/platform/visits'
import { MOVED } from '@yaks/sync'
import { ledgerOf } from './visit.ts'
import { stores } from './sweep.ts'
import { closed, collected } from './erase.ts'
import { BOT } from '@yaks/platform/bots'
import { mint } from '@yaks/graph/mint'
import { Stale } from '@yaks/graph/errors'
import { browserOf } from './session.ts'
import { call } from './tools.ts'

let env!: Env
let k = await fresh({}, (e) => env = e)
let dir = directoryOf(env.STORE)
let agent = connector(k, k.owner.cookie)
await agent.tool('app_new', {
  space: 'owner',
  slug: 'notes',
  title: 'Notes',
  access: 'private',
})
await agent.tool('app_files', {
  space: 'owner',
  app: 'notes',
  files: [
    { path: 'index.html', content: '<h1>Notes</h1>' },
    {
      path: 'vocab.json',
      content: JSON.stringify({
        $defs: {
          note: { properties: { title: txt } },
          visitor_line: {
            component: true,
            properties: { text: txt },
            floor: 'person',
          },
        },
      }),
    },
    {
      path: 'worker.js',
      content:
        "export default { fetch: () => new Response('', { status: 404 }) }",
    },
    {
      path: 'seed.json',
      content: JSON.stringify([{
        entity: { eid: '$a' },
        note: { title: 'Sample' },
      }]),
    },
  ],
})
await agent.tool('app_deploy', { space: 'owner', app: 'notes' })
await agent.tool('app_files', {
  space: 'owner',
  app: 'notes',
  files: [{ path: 'index.html', content: '<h1>Notes</h1>\n' }],
})
await agent.tool('app_deploy', { space: 'owner', app: 'notes' })
await agent.tool('graph_apply', {
  app: 'owner/notes',
  entities: [{ entity: { eid: '$mine' }, note: { title: 'Owner only' } }],
})
await agent.tool('app_publish', {
  space: 'owner',
  app: 'notes',
  name: 'notes',
})

let host = `owner.${k.host}`
let titles = async (c: ReturnType<typeof client>) =>
  (await c.get('q=.note')).map((r) => (r.note as { title: string }).title)
    .sort()
let adaIn = await signIn(k)
let ada = client(k, host, 'notes', adaIn.cookie)
let boIn = await signIn(k)
let bo = client(k, host, 'notes', boIn.cookie)
let owner = client(k, host, 'notes', k.owner.cookie)
let nobody = client(k, host, 'notes')

let sampleBefore = await titles(ada)
let me = await (await k.at(host, '/notes/api/who', { headers: ada.headers }))
  .json()
let page = async (headers: HeadersInit) =>
  await (await k.at(host, '/notes/', { headers })).text()
let adaPage = await page(ada.headers)
let ownerPage = await page(owner.headers)
let ownerMe = await (await k.at(host, '/notes/api/who', {
  headers: owner.headers,
})).json()
let grants = async (store: string, person: string) =>
  (await metaOf(storeOf(env.STORE, store)).query(
    line`.grant.person=${person}`,
    { trusted: true },
  )).map(({ entity, grant }) => ({ eid: entity.eid, grant }))
let first = await ada.post([{ entity: { eid: '$n' }, note: { title: 'Mine' } }])
let firstMoved = first.headers.get(MOVED)
await first.body?.cancel()
let [{ visit: adaVisit }] = await visits(ledgerOf(env), { by: adaIn.person })
let bornGrants = await grants(adaVisit.store, adaIn.person)
let adaAfter = await titles(ada)
let sample = (await titles(bo)).join()
let ownerRows = await titles(owner)
let [seedRow] = await ada.get('q=.note.title=Sample')
let edited = await ada.post([{
  entity: { eid: seedRow.entity.eid },
  note: { title: 'Sample, changed' },
}])
let editStatus = edited.status
await edited.body?.cancel()
let adaEdited = await titles(ada)
let second = await ada.post([{ entity: { eid: '$m' }, note: { title: 'Two' } }])
let secondMoved = second.headers.get(MOVED)
await second.body?.cancel()

// One browser's two writes at once make one store.
let [x, y] = await Promise.all([
  bo.post([{ entity: { eid: '$x' }, note: { title: 'X' } }]),
  bo.post([{ entity: { eid: '$y' }, note: { title: 'Y' } }]),
])
let boStatuses = [x.status, y.status]
await x.body?.cancel()
await y.body?.cancel()
let boRows = await titles(bo)
let boClaimed = (await visits(ledgerOf(env), { by: boIn.person })).length

// A browser nobody is signed in on: its cookie is all it is.
let opened = await k.at(host, '/notes/api/who')
let cookie = opened.headers.get('set-cookie')!.split(';')[0]
let meOut = await opened.json()
let out = client(k, host, 'notes', cookie)
let outBefore = await titles(out)
let outFirst = await out.post([{
  entity: { eid: '$o' },
  note: { title: 'Out' },
  visitor_line: { text: 'Hello' },
}])
let outFirstStatus = outFirst.status
let outMoved = outFirst.headers.get(MOVED)
await outFirst.body?.cancel()
let outAfter = await titles(out)
let outLines = await out.get('q=.visitor_line%20%3Fcreated')
let otherLines = await nobody.get('q=.visitor_line%20%3Fcreated')
let ownerLines = await owner.get('q=.visitor_line%20%3Fcreated')
let [outSeed] = await out.get('q=.note.title=Sample')
let outEdit = await out.post([{
  entity: { eid: outSeed.entity.eid },
  note: { title: 'Sample, mine' },
}])
let outEditStatus = outEdit.status
await outEdit.body?.cancel()
let letter = await out.post([{
  entity: { eid: '$l' },
  doc: { title: 'Hi', body: 'From the app' },
  mail: {},
  deliver: { to: outSeed.entity.eid },
}])
let refused = [letter.status, (await letter.json()).error.message]
let ownerAfter = await titles(owner)
let nobodyRows = await titles(nobody)

// The app's own doors, keyed on the app: a visit holds no level there, on the
// sample or in a store of its own, so each answers as it did before the app
// was published.
let APP_DOORS: [string, RequestInit?][] = [
  ['/env'],
  ['/fetch?url=' + encodeURIComponent('https://api.hub.test/?key=k')],
  ['/stats'],
  ['/line'],
  ['/commands'],
  ['/commands?at=connection:'],
  ['/command'],
  ['/command', {
    method: 'POST',
    body: JSON.stringify({ name: 'request', at: 'connection:' }),
  }],
  ['/service/connect', { method: 'POST', body: '{}' }],
  ['/ai/run', { method: 'POST', body: '{}' }],
  ['/pdf?page=1', { method: 'POST', body: 'x' }],
  // A visit's store is a copy whose prices the visitor may write (T-796).
  ['/pay/checkout', { method: 'POST', body: '{}' }],
]
let doors = (c: ReturnType<typeof client>) =>
  Promise.all(APP_DOORS.map(async ([path, init]) => {
    let res = await k.at(host, `/notes/api${path}`, {
      ...init,
      headers: c.headers,
    })
    await res.body?.cancel()
    return res.status
  }))
let atDoors = {
  sample: await doors(nobody),
  own: await doors(out),
  signedIn: await doors(ada),
}

let vias = (await meta(env).query('.visit')).length
let app = (await dir.app((await dir.space('owner'))!, 'notes'))!
let sampleGrants = await grants(app.demo!.store, adaIn.person)
let sourceGrants = await grants(app.store!, adaIn.person)

// The app's worker, as the shim runs it: it reads the store as the app and
// its page as the visitor, each through the kernel with the grant it was
// handed, which names the store the visit is served from; then it writes as
// the app, and reads again.
let back = (path: string, grant: string) =>
  k.at(host, `/notes/${path}`, { headers: { [GRANT]: grant } })
    .then(async (res) => `${res.status} ${await res.text()}`)
let notes = (rows: string) =>
  rows.startsWith('200 ')
    ? JSON.parse(rows.slice(4)).map((r: { note: { title: string } }) =>
      r.note.title
    ).sort()
    : rows
let invalidWrite = JSON.stringify([{
  entity: { eid: '$invalid' },
  note: { title: 'Not saved', misspelled: true },
}])
let worker = {
  get: () => ({
    fetch: async (r: Request) => {
      let path = new URL(r.url).pathname
      if (path.endsWith('/refused')) {
        return k.at(host, '/notes/api/apply', {
          method: 'POST',
          headers: { [GRANT]: r.headers.get(SELF)! },
          body: invalidWrite,
        })
      }
      if (!path.endsWith('/held')) {
        return new Response('not found', { status: 404 })
      }
      let rows = await back('api/query?.note', r.headers.get(SELF)!)
      let page = await back('', r.headers.get(GRANT)!)
      let wrote = (await k.at(host, '/notes/api/apply', {
        method: 'POST',
        headers: { [GRANT]: r.headers.get(SELF)! },
        body: JSON.stringify([{ entity: { eid: '$w' }, note: { title: 'W' } }]),
      })).status
      let after = await back('api/query?.note', r.headers.get(GRANT)!)
      return Response.json({ rows, page, wrote, after })
    },
  }),
} as unknown as Env['DISPATCH']
let worked = async (res: Response) => {
  let { rows, page, wrote, after } = await res.json()
  return {
    rows: notes(rows),
    page: page.slice(0, 3),
    wrote,
    after: notes(after),
  }
}
env.DISPATCH = worker
let ownAnswer = await k.at(host, '/notes/held', {
  method: 'POST',
  headers: out.headers,
})
let ownMoved = ownAnswer.headers.get(MOVED)
let workedOwn = await worked(ownAnswer)
delete (env as Partial<Env>).DISPATCH

let viaOf = async (cookie: string) => {
  let req = new Request(`https://${host}/notes/`, { headers: { cookie } })
  return (await browserOf(req, k.secret, env))!.via
}
let adaVia = await viaOf(adaIn.cookie)
let guestVia = await viaOf(cookie)
let ledger = ledgerOf(env)
let attemptInstall = (person: string, instrument: string) =>
  call(
    { env, dir, person, who: { person, via: 'session', instrument } },
    'app_install',
    { name: 'notes', visit: true },
  )
    .then((out) => out.value, (error: Error) => error.message)
let claimedVisit = await visitOf(ledger, adaVia, app.eid)
let wrongClaim = await attemptInstall(boIn.person, adaVia)
let noClaim = await attemptInstall(boIn.person, guestVia)
let afterRefused = await visitOf(ledger, adaVia, app.eid)

// The reservation checks the claim even if the caller read the visit earlier.
await assertRejects(
  () =>
    adopt(ledger, boIn.person, adaVia, app.eid, claimedVisit!.store, mint()),
  Stale,
)
let reserved = mint()
await adopt(
  ledger,
  adaIn.person,
  adaVia,
  app.eid,
  claimedVisit!.store,
  reserved,
)
await assertRejects(
  () =>
    adopt(ledger, adaIn.person, adaVia, app.eid, claimedVisit!.store, mint()),
  Stale,
)
await unadopt(ledger, adaVia, app.eid, reserved)

// Ada installs, keeping what she made.
let install = () =>
  k.at(k.host, '/install?name=notes', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      cookie: adaIn.cookie,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: '',
  })
let offered = await (await k.at(k.host, '/install?name=notes', {
  headers: { cookie: adaIn.cookie },
})).text()
let installed = await install()
let kept = new URL(installed.headers.get('location') ?? 'https://none/')
await installed.body?.cancel()
let again = await install()
let wrongRepeat = await attemptInstall(boIn.person, adaVia)
let againAt = again.headers.get('location')
await again.body?.cancel()
let adopted = client(
  k,
  kept.host,
  kept.pathname.split('/')[1],
  adaIn.cookie,
)
let adoptedSpace = (await dir.space(kept.hostname.split('.')[0]))!
let adoptedApp = (await dir.app(adoptedSpace, kept.pathname.split('/')[1]))!
let retainedGrants = await grants(adoptedApp.store!, adaIn.person)
let adoptedRows = await titles(adopted)
let adoptedWrite = await adopted.post([
  { entity: { eid: '$k' }, note: { title: 'Kept' } },
])
let adoptedStatus = adoptedWrite.status
await adoptedWrite.body?.cancel()
let sent = await k.at(host, '/notes/', {
  redirect: 'manual',
  headers: { cookie: adaIn.cookie, 'sec-fetch-mode': 'navigate' },
})
await sent.body?.cancel()
let demoAfter = await titles(ada)
let adoptedAgain = await titles(adopted)

// What a sweep reaches, and what makes no store.
let listed = (await stores(env)).map((s) => s.at)
// Ada's store is her app's now, so it is neither a visit nor counted.
let crowding = [
  await crowded(ledgerOf(env), app.eid, 2),
  await crowded(ledgerOf(env), app.eid, 3),
]
let cy = await signIn(k, `cy-${crypto.randomUUID()}${BOT}`)
let cyc = client(k, host, 'notes', cy.cookie)
env.BIRTH_RATE = { limit: () => Promise.resolve({ success: false }) }
let held = await cyc.post([{ entity: { eid: '$c' }, note: { title: 'C' } }])
let heldAnswer = { status: held.status, ...await held.json() }
delete env.BIRTH_RATE
let before = new Set((await visits(ledgerOf(env))).map((g) => g.eid))
let made = await cyc.post([{ entity: { eid: '$c' }, note: { title: 'C' } }])
await made.body?.cancel()
let cys = (await meta(env).query('.visit ?edge'))
  .find((r) => !before.has(r.entity.eid))!

let claimedLapsed =
  (await lapsed(ledgerOf(env), new Date(Date.now() + 2 * KEPT)))
    .filter((g) => g.eid == cys.entity.eid).length
// A closed account takes its store; a store nobody claimed lasts 90 days.
await closed(env, dir, cy.email, { person: k.owner.person, role: 'owner' })
let afterClosing = (await visits(ledgerOf(env))).length
let soon = (await lapsed(ledgerOf(env))).length
let later = new Date(Date.now() + KEPT + 86_400_000)
let lapsing = (await lapsed(ledgerOf(env), later)).length
await collected(env, later)
let afterSweep = (await visits(ledgerOf(env))).length
let adaAgain = await titles(ada)
let adoptedSwept = await titles(adopted)

// A browser that keeps the cookies its answers set, which say which stores it
// holds (visit.ts `ownOf`), and how many store hops each answer took.
let browser = (...start: string[]) => {
  let jar = new Map<string, string>()
  let keep = (c: string) => {
    let [pair] = c.split(';'), at = pair.indexOf('=')
    jar.set(pair.slice(0, at), pair.slice(at + 1))
  }
  start.forEach(keep)
  let at = async (path: string, init: RequestInit = {}) => {
    let cookie = [...jar].map(([n, v]) => `${n}=${v}`).join('; ')
    let res = await k.at(host, `/notes${path}`, {
      ...init,
      headers: { ...init.headers as object, ...cookie ? { cookie } : {} },
    })
    res.headers.getSetCookie().forEach(keep)
    let hops = Number(
      res.headers.get('server-timing')?.match(/(?:^|, )hops;dur=(\d+)/)?.[1],
    )
    return { res, hops }
  }
  let rows = async () => {
    let { res, hops } = await at('/api/query?q=.note')
    let titles = ((await res.json()) as { note: { title: string } }[])
      .map((r) => r.note.title).sort()
    return { titles, hops }
  }
  let write = async (title: string) => {
    let { res } = await at('/api/apply', {
      method: 'POST',
      body: JSON.stringify([{ entity: { eid: '$w' }, note: { title } }]),
    })
    await res.body?.cancel()
    return res.headers.get(MOVED)
  }
  return { at, rows, write, jar }
}
// Count birth attempts at the limiter and stores in the app's directory.
let birthCalls = 0
env.BIRTH_RATE = {
  limit: () => {
    birthCalls++
    return Promise.resolve({ success: true })
  },
}
let visitCount = async () =>
  (await visits(ledgerOf(env), { app: app.eid })).length
let refusedFirst = async (b: ReturnType<typeof browser>, res: Response) => ({
  status: res.status,
  message: (await res.json()).error?.message,
  moved: res.headers.get(MOVED),
  holds: b.jar.has(storeCookie(app.eid)),
  calls: birthCalls,
  visits: await visitCount(),
})
let beforeDee = await visitCount()
let dee = browser()
await (await dee.at('/')).res.body?.cancel()
let deeListed = [dee.jar.has(STORES), dee.jar.has(storeCookie(app.eid))]
let deeRefused = await refusedFirst(
  dee,
  (await dee.at('/api/apply', {
    method: 'POST',
    body: invalidWrite,
  })).res,
)
let dry = (await dee.at('/api/apply?check=1', {
  method: 'POST',
  body: JSON.stringify([{ entity: { eid: '$dry' }, note: { title: 'Dry' } }]),
})).res
let deeCheck = [
  dry.status,
  dry.headers.get(MOVED),
  dee.jar.has(storeCookie(app.eid)),
  birthCalls,
  await visitCount(),
]
await dry.body?.cancel()
let deeSample = await dee.rows()
let deeMoved = await dee.write('Dee')
let afterDee = [birthCalls, await visitCount()]
let deeHolds = dee.jar.get(storeCookie(app.eid)) == dee.jar.get(STORES)
let deeOwn = await dee.rows()

// A browser that has only read the sample, whose app's worker writes for it.
let hal = browser()
await (await hal.at('/')).res.body?.cancel()
env.DISPATCH = worker
birthCalls = 0
let beforeHal = await visitCount()
let halRefused = await refusedFirst(
  hal,
  (await hal.at('/refused', {
    method: 'POST',
  })).res,
)
let halSample = (await hal.rows()).titles
let halAnswer = (await hal.at('/held', { method: 'POST' })).res
let afterHal = [birthCalls, await visitCount()]
delete env.BIRTH_RATE
let halMoved = halAnswer.headers.get(MOVED)
let workedSample = await worked(halAnswer)
delete (env as Partial<Env>).DISPATCH
let halHolds = hal.jar.get(storeCookie(app.eid)) == hal.jar.get(STORES)
let halRows = (await hal.rows()).titles
let sampleAfterHal = await titles(nobody)
// A streaming first write checks only its first transaction. That chunk
// must land before a bad later line is reported.
let importer = browser()
await (await importer.at('/')).res.body?.cancel()
let importLines = Array.from({ length: CHUNK }, (_, n) =>
  JSON.stringify({
    entity: { eid: `$import${n}` },
    note: { title: `Imported ${n}` },
  }))
let importBad = JSON.stringify(JSON.parse(invalidWrite)[0])
let importAt = async (lines: string[]) => {
  let { res } = await importer.at('/api/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/x-ndjson' },
    body: lines.join('\n'),
  })
  let rows = (await res.text()).trim().split('\n').map((row) => JSON.parse(row))
  return {
    status: res.status,
    moved: res.headers.get(MOVED),
    holds: importer.jar.has(storeCookie(app.eid)),
    visits: await visitCount(),
    rows: rows.length - 1,
    refusal: rows.at(-1),
  }
}
let beforeImport = await visitCount()
let importRefused = await importAt([importLines[0], '', importBad])
let importSample = (await importer.rows()).titles
let importPartial = await importAt([...importLines, '', importBad])
let importedNotes = (await importer.rows()).titles

// Bo's store is from before the cookies: his browser has none.
let boBrowser = browser(boIn.cookie)
let boFirst = await boBrowser.rows()
let boListed =
  boBrowser.jar.get(storeCookie(app.eid)) == boBrowser.jar.get(STORES)
let boNext = await boBrowser.rows()
// Cookies another instrument was given say nothing about this one.
let crossed = browser(
  boIn.cookie,
  `${STORES}=${dee.jar.get(STORES)}`,
)
let boCrossed = await crossed.rows()
// The same browser asking the same thing, with and without its cookies.
let eve = browser()
await (await eve.at('/')).res.body?.cancel()
let eveSaid = await eve.rows()
let eveSilent = await browser(`yak_session=${eve.jar.get('yak_session')}`)
  .rows()
let stranger = browser()
let strangerFirst = await stranger.rows()
let strangerNext = await stranger.rows()
// A person signed in with no seat here, their browser holding its cookies:
// the page, and the first thing it asks, each in one directory trip.
let fay = browser((await signIn(k)).cookie)
await (await fay.at('/')).res.body?.cancel()
let fayAsked = []
for (let path of ['/', '/api/who']) {
  let { res, hops } = await fay.at(path)
  fayAsked.push([res.status, hops])
  await res.body?.cancel()
}
// A required reload in a later deploy is visible to the owner.
let published = app.published!.version
for (let n of [1, 2]) {
  await agent.tool('app_files', {
    space: 'owner',
    app: 'notes',
    files: [{ path: 'index.html', content: `<h1>Notes ${n}</h1>` }],
  })
  await agent.tool('app_deploy', {
    space: 'owner',
    app: 'notes',
    ...(n == 2 ? { reload: 'required' } : {}),
  })
}
let latest = published + 2
let releases = (c: ReturnType<typeof client>) =>
  Promise.all(
    [published - 1, published, published + 1, latest, latest + 1].map(
      async (version) => {
        let res = await k.at(host, `/notes/api/release?version=${version}`, {
          headers: c.headers,
        })
        return [res.status, await res.json()]
      },
    ),
  )
let told = {
  sample: await releases(nobody),
  own: await releases(out),
  signedIn: await releases(ada),
  owner: await releases(owner),
}
await k.stop()

test('a stranger reads the sample and hears they may write', () => {
  assertEquals(sampleBefore, ['Sample'])
  assertEquals(me.writes, true)
  assertEquals(me.visit, { kept: false })
  assertEquals(ownerMe.visit, null)
})

test('a stranger’s page wears the bar that keeps it, and a member’s none', () => {
  assertStringIncludes(
    adaPage,
    `data-yak-keep="https://${k.host}/install?name=notes" data-yak-keep-says="Keep it"`,
  )
  assert(!ownerPage.includes('data-yak-keep'))
})

test('their first write gives them a store of their own, and goes there', () => {
  assertEquals(firstMoved, '1')
  assertEquals(adaAfter, ['Mine', 'Sample'])
  assertEquals(secondMoved, null)
})

test('a seed row is theirs to change in their store', () => {
  assertEquals(editStatus, 200)
  assertEquals(adaEdited, ['Mine', 'Sample, changed'])
})

test('nobody else sees it: not the owner, not another stranger', () => {
  assertEquals(sample, 'Sample')
  assertEquals(ownerRows, ['Owner only', 'Sample'])
})

test('two writes at once make one store', () => {
  assertEquals(boStatuses, [200, 200])
  assertEquals(boRows, ['Sample', 'X', 'Y'])
  assertEquals(vias, 3)
})

test('a signed-in stranger’s store is theirs from its first write', () => {
  assertEquals(boClaimed, 1)
})

test('birth records a signed-in visitor’s editor grant only in their store', () => {
  assertEquals(bornGrants.map((row) => row.grant), [
    { app: app.eid, person: adaIn.person, access: 'editor' },
  ])
  assertEquals(sampleGrants, [])
  assertEquals(sourceGrants, [])
})

test('adoption keeps the visit’s editor grant without granting it on the new app', () => {
  assertEquals(adoptedApp.store, adaVisit.store)
  assertEquals(retainedGrants, bornGrants)
})

test('the app’s worker reads the store its stranger is served from', () => {
  assertEquals(workedOwn, {
    rows: ['Out', 'Sample, mine'],
    page: '200',
    wrote: 200,
    after: ['Out', 'Sample, mine', 'W'],
  })
  assertEquals(ownMoved, null)
})

test('a refused first browser write leaves the visitor on the sample', () => {
  let { message, ...birth } = deeRefused
  assertStringIncludes(message, 'misspelled')
  assertEquals(birth, {
    status: 400,
    moved: null,
    holds: false,
    calls: 0,
    visits: beforeDee,
  })
  assertEquals(deeSample.titles, ['Sample'])
  assertEquals(afterDee, [1, beforeDee + 1])
})

test('a refused first NDJSON chunk keeps its line number and creates no store', () => {
  let { refusal, ...answer } = importRefused
  assertStringIncludes(refusal.message, 'misspelled')
  assertEquals([refusal.line, refusal.committed], [3, 0])
  assertEquals(answer, {
    status: 200,
    moved: null,
    holds: false,
    visits: beforeImport,
    rows: 0,
  })
  assertEquals(importSample, ['Sample'])
})

test('a valid first NDJSON chunk creates the store and survives a later refusal', () => {
  let { refusal, ...answer } = importPartial
  assertStringIncludes(refusal.message, 'misspelled')
  assertEquals([refusal.line, refusal.committed], [CHUNK + 2, CHUNK])
  assertEquals(answer, {
    status: 200,
    moved: '1',
    holds: true,
    visits: beforeImport + 1,
    rows: CHUNK,
  })
  assertEquals(
    importedNotes,
    ['Sample', ...importLines.map((row) => JSON.parse(row).note.title)].sort(),
  )
})

test('a successful dry run does not create a visitor store', () => {
  assertEquals(deeCheck, [200, null, false, 0, beforeDee])
})

test('a refused first worker write leaves the visitor on the sample', () => {
  let { message, ...birth } = halRefused
  assertStringIncludes(message, 'misspelled')
  assertEquals(birth, {
    status: 400,
    moved: null,
    holds: false,
    calls: 0,
    visits: beforeHal,
  })
  assertEquals(halSample, ['Sample'])
  assertEquals(afterHal, [1, beforeHal + 1])
})

test('the app’s worker writing for a stranger on the sample gives them a store of their own', () => {
  assertEquals(workedSample, {
    rows: ['Sample'],
    page: '200',
    wrote: 200,
    after: ['Sample', 'W'],
  })
  assert(halHolds)
  assertEquals(halMoved, '1')
  assertEquals(halRows, ['Sample', 'W'])
  assertEquals(sampleAfterHal, ['Sample'])
})

test('the sample is not the app’s store', () => {
  assert(app.demo)
  assertNotEquals(app.demo.store, app.store)
})

test('signed out, a browser reads the sample and its first write gives it a store', () => {
  assertEquals(meOut.writes, true)
  assertEquals(outBefore, ['Sample'])
  assertEquals(outFirstStatus, 200)
  assertEquals(outMoved, '1')
  assertEquals(outAfter, ['Out', 'Sample'])
  assertEquals(outEditStatus, 200)
  assertEquals(nobodyRows, ['Sample'])
  assertEquals(ownerAfter, ['Owner only', 'Sample'])
})

test('a signed-out visitor writes a person-floored component with only a browser byline', () => {
  assertEquals(outLines.length, 1)
  assertEquals(outLines[0].visitor_line, { text: 'Hello' })
  let created = outLines[0].created as { by?: string; via?: string }
  assert(created.via)
  assert(!created.by)
  assertEquals(otherLines, [])
  assertEquals(ownerLines, [])
})

test('a visitor holds no level at the app’s own doors: no key, no budget', () => {
  let all = (status: number) => APP_DOORS.map(() => status)
  assertEquals(atDoors, { sample: all(401), own: all(401), signedIn: all(403) })
})

test('a stranger is told only of the releases the app offers', () => {
  let missing = told.owner[4]
  assertEquals(missing[0], 404)
  let offered = [
    [200, { version: published, reload: 'optional' }],
    [200, { version: published }],
    missing,
    missing,
    missing,
  ]
  assertEquals(told, {
    sample: offered,
    own: offered,
    signedIn: offered,
    owner: [
      [200, { version: latest, reload: 'required' }],
      [200, { version: latest, reload: 'required' }],
      [200, { version: latest, reload: 'required' }],
      [200, { version: latest }],
      missing,
    ],
  })
})

test('a visitor sends no mail from the app’s address', () => {
  assertEquals(refused[0], 403)
  assertStringIncludes(refused[1], 'may not write deliver')
})

test('a sweep reaches the sample and every visitor store', () => {
  assert(listed.includes('owner/notes sample'))
  assertEquals(listed.filter((at) => at == 'owner/notes visit').length, 2)
})

test('past its rate or its cap, a first write is asked to sign up', () => {
  assertEquals(crowding, [true, false])
  assertEquals(heldAnswer.status, 429)
  assertEquals(heldAnswer.error.code, 'sign_up')
  assert(heldAnswer.error.signIn)
})

test('a closed account takes the store its browser was given', () => {
  assertEquals(claimedLapsed, 0)
  assertEquals(afterClosing, 3)
})

test('unused visitor stores survive the sweep with their saved data', () => {
  assertEquals([soon, lapsing], [0, 1])
  assertEquals(afterSweep, afterClosing)
  assertEquals(adaAgain, ['Sample'])
})

test('installing a visit requires its directory claim, even on a repeat install', () => {
  for (let answer of [wrongClaim, noClaim, wrongRepeat]) {
    assert(typeof answer == 'string')
    assertStringIncludes(answer, 'this account has no visit to keep')
  }
  assertEquals(afterRefused, claimedVisit)
})

test('installing keeps what they made, in their own app', () => {
  assertStringIncludes(offered, 'What you made in this browser comes with it')
  assertEquals(installed.status, 303)
  assertEquals(adoptedRows, ['Mine', 'Sample, changed', 'Two'])
  assertEquals(adoptedStatus, 200)
  assertEquals(adoptedAgain, ['Kept', 'Mine', 'Sample, changed', 'Two'])
})

test('installing twice is the one app, and the demo sends them to it', () => {
  assertEquals(againAt, kept.href)
  assertEquals(sent.status, 303)
  assertEquals(sent.headers.get('location'), kept.href)
  assertEquals(demoAfter, ['Sample'])
})

test('an installed visit is its app’s, and no sweep takes it', () => {
  assertEquals(adoptedSwept, ['Kept', 'Mine', 'Sample, changed', 'Two'])
})

test('a browser says which stores it holds, and is read whole once when it says nothing', () => {
  assertEquals(deeListed, [true, false])
  assertEquals(deeSample.titles, ['Sample'])
  assertEquals(deeMoved, '1')
  assert(deeHolds)
  assertEquals(deeOwn.titles, ['Dee', 'Sample'])
  assertEquals(boFirst.titles, ['Sample', 'X', 'Y'])
  assert(boListed)
  assertEquals(boNext.titles, ['Sample', 'X', 'Y'])
  assertEquals(boCrossed.titles, ['Sample', 'X', 'Y'])
})

test('a browser whose cookies say it holds no store of the app asks the directory nothing', () => {
  assertEquals([eveSaid.titles, eveSilent.titles], [['Sample'], ['Sample']])
  assertEquals(eveSaid.hops + 1, eveSilent.hops)
})

test('a person with no seat waits on the one read that routes them, page and me alike', () => {
  assertEquals(fayAsked, [[200, 1], [200, 1]])
})

test('a browser that came with no cookie asks the directory nothing of its stores', () => {
  assertEquals(strangerFirst.titles, ['Sample'])
  assertEquals(strangerFirst.hops, strangerNext.hops)
  assert(stranger.jar.has(STORES))
})
