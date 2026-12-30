import { equal, test } from '@yaks/testing'
import { fakeDb } from '../client/testing.ts'
import {
  arriving,
  arrivingProgram,
  leaves,
  leavingProgram,
} from './handover.ts'

let OLD = 'https://ada.yaks.app', NEW = 'https://bea.yaks.app'

let asked = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => no(r.error)
  })

let storage = (held: Record<string, string> = {}) => {
  let map = new Map(Object.entries(held))
  return {
    get length() {
      return map.size
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    all: () => Object.fromEntries(map),
  }
}

type Heard = (e: { origin: string; source: unknown; data: unknown }) => void
let origin = (at: string, local = {}, tab = {}) => {
  let hears: Heard[] = []
  let gone = Promise.withResolvers<string>()
  return {
    at,
    indexedDB: fakeDb(),
    localStorage: storage(local),
    sessionStorage: storage(tab),
    location: { origin: at, hash: '#part', replace: gone.resolve },
    addEventListener: (_: string, hear: Heard) => void hears.push(hear),
    hear: (e: Parameters<Heard>[0]) => hears.forEach((h) => h(e)),
    gone: gone.promise,
  }
}
type Origin = ReturnType<typeof origin>

let run = (program: string, at: Origin, more: object, args: unknown[]) => {
  let globals = { ...at, ...more }
  return new Function(...Object.keys(globals), `return (${program})`)(
    ...Object.values(globals),
  )(...args)
}

// The old name's page over the new name's frame, as a browser joins them.
let handed = async (from: Origin, to: Origin) => {
  let send = (into: Origin, source: unknown, sender: string) => ({
    postMessage: (data: unknown) => {
      let copy = structuredClone(data)
      queueMicrotask(() => into.hear({ origin: sender, source, data: copy }))
    },
  })
  let parent: object = {}, inside: object = {}
  Object.assign(parent, send(from, inside, to.at))
  Object.assign(inside, send(to, parent, from.at))
  let document = {
    cookie: '',
    createElement: () => ({ contentWindow: inside }),
    body: { append: () => run(arrivingProgram, to, { parent }, [from.at]) },
  }
  await run(leavingProgram, from, { document }, [`${to.at}/x`, to.at, 'frame'])
  return { cookie: document.cookie, went: await from.gone }
}

let base = async (at: Origin, rows: object[]) => {
  let r = at.indexedDB.open('box', 3)
  r.onupgradeneeded = () =>
    r.result.createObjectStore('kept', { keyPath: 'id' })
      .createIndex('by', 'at')
  let db = await asked(r)
  let s = db.transaction('kept', 'readwrite').objectStore('kept')
  await Promise.all(rows.map((row) => asked(s.add(row))))
  db.close()
}

test('what a browser kept at the old name is at the new one, and what is there stands', async () => {
  let draft = (at: string) => `yaks:drafts:${at}/x/api/|guest:draft:note`
  let from = origin(
    OLD,
    { sound: 'loud', look: 'old', [draft(OLD)]: `see ${OLD}` },
    { hero: 'h1' },
  )
  let to = origin(NEW, { look: 'new' })
  await base(from, [
    { id: `["${OLD}/x","k"]`, scope: `${OLD}/x`, text: `see ${OLD}` },
    { id: 'both', text: 'old' },
  ])
  await base(to, [{ id: 'both', text: 'new' }])
  let { cookie, went } = await handed(from, to)
  equal(went, `${NEW}/x#part`)
  equal(cookie.split(';')[0], 'yak_left=bea.yaks.app')
  equal(to.localStorage.all(), {
    look: 'new',
    sound: 'loud',
    [draft(NEW)]: `see ${OLD}`,
  })
  equal(to.sessionStorage.all(), { hero: 'h1' })
  let db = await asked(to.indexedDB.open('box'))
  equal(await asked(db.transaction('kept').objectStore('kept').getAll()), [
    { id: `["${NEW}/x","k"]`, scope: `${NEW}/x`, text: `see ${OLD}` },
    { id: 'both', text: 'new' },
  ])
  db.close()
  equal(from.localStorage.length, 3)
})

test('a browser hands over once, and only from a page it opened before', () => {
  let ask = (cookie: string, dest = 'document') =>
    leaves(
      new Request(`${OLD}/x/`, {
        headers: {
          cookie,
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': dest,
        },
      }),
      'bea.yaks.app',
    )
  equal(ask('yak_space=ada.1'), true)
  equal(ask(''), false)
  equal(ask('yak_space=ada.1', 'image'), false)
  equal(ask('yak_space=ada.1; yak_left=bea.yaks.app'), false)
  equal(ask('yak_space=ada.1; yak_left=cy.yaks.app'), true)
})

test('a space takes a handover only from a name it left', async () => {
  let dir = {
    space: () => Promise.resolve({ eid: 's', store: 'ada.1' }),
    formerly: (slug: string) =>
      Promise.resolve(
        slug == 'ada' ? { eid: 's' } : slug == 'cy' ? { eid: 'c' } : null,
      ),
  }
  let at = async (from: string) =>
    (await arriving(
      new Request(`${NEW}/_yaks/arrive?from=${from}`),
      'bea',
      dir,
    ))?.headers.get('content-security-policy') ?? null
  equal(await at('ada'), `frame-ancestors ${OLD}`)
  equal(await at('cy'), null)
  equal(await at('nobody'), null)
  equal(await at('bea'), null)
})
