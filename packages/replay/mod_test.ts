import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { parseHTML } from 'linkedom'
import {
  answer,
  BLOCKED,
  broughtBy,
  type Chunk,
  eventsOf,
  forget,
  heat,
  lasted,
  reached,
  recent,
  type Rows,
  session,
  sessionsOf,
  skipped,
} from './mod.ts'
import { replayDoc } from './vocab.ts'
import { recorded, tabOf } from './start.ts'
import { masking, scrub } from './privacy.ts'
import { inert } from './inert.ts'

let SESSION = crypto.randomUUID()
let VIEW = crypto.randomUUID()
let AT = Date.parse('2026-12-04T12:00:00Z')

let chunk = (over: Partial<Chunk> = {}): Chunk => ({
  session: SESSION,
  view: VIEW,
  seq: 0,
  path: '/',
  at: AT,
  width: 1280,
  height: 800,
  page: 3200,
  depth: 0.25,
  clicks: [],
  events: [{ timestamp: AT + 50 }],
  ...over,
})

// A site's keeping: a graph over the replay words, and a bucket in memory.
let site = () => {
  let vocab = loadVocab([replayDoc])
  let g = graph({ storage: ram(vocab), vocab })
  let bucket = new Map<string, Uint8Array<ArrayBuffer>>()
  let objects = {
    put: (key: string, bytes: unknown) => {
      bucket.set(key, bytes as Uint8Array<ArrayBuffer>)
      return Promise.resolve()
    },
    read: (key: string) => Promise.resolve(bucket.get(key) ?? null),
    list: (prefix: string) =>
      Promise.resolve(
        [...bucket.keys()].filter((k) => k.startsWith(prefix)).sort(),
      ),
    delete: (keys: string | string[]) => {
      for (let k of [keys].flat()) bucket.delete(k)
      return Promise.resolve()
    },
  }
  let rows: Rows = { query: (q) => g.read(q), apply: (b) => g.apply(b) }
  return { rows, objects, bucket, at: { rows, objects } }
}

let post = async (body: unknown, gz = true) => {
  let bytes = new TextEncoder().encode(JSON.stringify(body))
  return new Request('https://yaks.app/api/replay', {
    method: 'POST',
    headers: { 'content-type': gz ? 'application/gzip' : 'application/json' },
    body: gz
      ? await new Response(
        new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')),
      ).bytes()
      : bytes,
  })
}

test('a page view is kept as its chunks and one row, its clicks a row each', async () => {
  let s = site()
  equal((await answer(await post(chunk()), s.at)).status, 204)
  let later = chunk({
    seq: 1,
    depth: 0.8,
    clicks: [{ n: 0, x: 640, y: 120 }, { n: 1, x: 10, y: 3000 }],
    events: [{ timestamp: AT + 9_000 }],
  })
  equal((await answer(await post(later, false), s.at)).status, 204)
  equal([...s.bucket.keys()], [
    `replay/${SESSION}/${VIEW}/00000`,
    `replay/${SESSION}/${VIEW}/00001`,
  ])
  let [view] = await recent(s.rows, new Date(AT - 1))
  equal(
    [view.path, view.depth, view.until],
    ['/', 0.8, '2026-12-04T12:00:09.000Z'],
  )
  let { views, spots } = await heat(s.rows, '/', new Date(AT - 1))
  equal(views.length, 1)
  equal(spots.map((p) => [p.x, p.y, p.width]).sort((a, b) => b[0] - a[0]), [[
    640,
    120,
    1280,
  ], [
    10,
    3000,
    1280,
  ]])
  equal(
    (await eventsOf(s.objects, view)).map((e) =>
      (e as Chunk['events'][0]).timestamp
    ),
    [AT + 50, AT + 9_000],
  )
})

test('the door refuses what is not a chunk, and paths never recorded', async () => {
  let s = site()
  let said = async (body: unknown) => {
    let r = await answer(await post(body), s.at, ['/admin'])
    return r.status == 204 ? 'kept' : (await r.json()).message
  }
  equal(await said(chunk({ path: '/admin/replays' })), 'path is never recorded')
  equal(await said(chunk({ session: 'ada' })), 'session is not an id')
  equal(await said(chunk({ depth: 2 })), 'depth is not a share')
  equal(await said(chunk({ path: '/?q=1' })), 'path is not a path')
  equal(
    await said(chunk({ clicks: [{ n: 0, x: -1, y: 0 }] })),
    'clicks is not a list of clicks',
  )
  equal(await said(chunk({ path: '/administer' })), 'kept')
  equal(
    (await answer(new Request('https://yaks.app/api/replay'), s.at)).status,
    405,
  )
  equal(s.bucket.size, 1)
})

test('a session is its tab’s page views in order, and lasts first to last', async () => {
  let s = site()
  let next = crypto.randomUUID()
  await answer(
    await post(
      chunk({
        view: next,
        path: '/login',
        at: AT + 60_000,
        events: [{ timestamp: AT + 90_000 }],
      }),
    ),
    s.at,
  )
  await answer(await post(chunk()), s.at)
  let views = await session(s.rows, SESSION)
  equal(views.map((v) => v.path), ['/', '/login'])
  let [one] = sessionsOf(await recent(s.rows, new Date(AT - 1)))
  equal(lasted(one), 90_000)
})

test('sessions are found by what brought them, whole, and a later chunk moves nothing', async () => {
  let s = site()
  let app = crypto.randomUUID()
  let keep = async (over: Partial<Chunk>, brought = {}) =>
    equal(
      (await answer(await post(chunk(over)), s.at, [], brought)).status,
      204,
    )
  let [ad, other, badge] = [1, 2, 3].map(() => crypto.randomUUID())
  let build = { campaign: 'x/cpc/games', content: 'build' }
  await keep({ session: ad, from: 't.co' }, build)
  await keep({ session: ad, seq: 1 }, { campaign: 'meta//pilot' })
  await keep({
    session: ad,
    view: crypto.randomUUID(),
    path: '/pricing',
    at: AT + 5,
  })
  await keep({ session: other, view: crypto.randomUUID() }, {
    ...build,
    content: 'play',
  })
  await keep({ session: badge, view: crypto.randomUUID() }, { app })
  let found = async (by: Parameters<typeof broughtBy>[2]) =>
    (await broughtBy(s.rows, new Date(AT - 1), by)).map((t) => t.session)
  equal(await found(build), [ad])
  equal(
    (await found({ campaign: build.campaign })).sort(),
    [ad, other].sort(),
  )
  equal(await found({ campaign: 'meta//pilot' }), [])
  equal(await found({ from: 't.co' }), [ad])
  equal(await found({ app: [app, crypto.randomUUID()] }), [badge])
  let [tab] = await broughtBy(s.rows, new Date(AT - 1), build)
  equal(tab.views.map((v) => v.path), ['/', '/pricing'])
  equal(
    (await answer(await post(chunk({ from: 'a.test/x?q=1' })), s.at)).status,
    400,
  )
})

test('page views are forgotten with their clicks and chunks 90 days on', async () => {
  let s = site()
  await answer(await post(chunk({ clicks: [{ n: 0, x: 1, y: 1 }] })), s.at)
  equal(await forget(s.at, new Date(AT + 89 * 86_400_000)), 0)
  equal(await forget(s.at, new Date(AT + 91 * 86_400_000)), 1)
  equal(s.bucket.size, 0)
  equal((await heat(s.rows, '/', new Date(0))).spots, [])
})

test('scroll depth is the share of views reaching each quarter', () => {
  equal(
    reached([{ depth: 0.3 }, { depth: 1 }]).map((r) => r.of),
    [1, 0.5, 0.5, 0.5],
  )
})

test('what a person types and what is private are never shown', () => {
  let { document } = parseHTML(
    `<div data-site-home><h1>Build apps</h1><p contenteditable>my draft</p></div>
    <main><p>Ada's recipes</p><div data-replay-block>secret</div></main>`,
  )
  let mask = masking('[data-site-home]')
  let [h1, typed, mine] = [...document.querySelectorAll('h1, p')]
  equal(mask('Build apps', h1), 'Build apps')
  equal(mask('my draft', typed), '** *****')
  equal(mask("Ada's recipes", mine), '***** *******')
  equal(masking()('Build apps', h1), '***** ****')
  equal(
    document.querySelector('div[data-replay-block]')!.matches(BLOCKED),
    true,
  )
})

test('what attributes say is hidden outside what is shown, and values everywhere', () => {
  let snapshot = {
    type: 2,
    data: {
      node: {
        id: 1,
        attributes: { title: 'Ada Lovelace', class: 'Desk' },
        childNodes: [{
          id: 2,
          attributes: { 'aria-label': 'Sign up', value: 'ada@x.com' },
        }],
      },
    },
  }
  let changed = {
    type: 3,
    data: {
      source: 0,
      adds: [{
        node: {
          id: 3,
          attributes: { 'data-view': '{"person":"ada-lovelace"}' },
        },
      }],
      attributes: [{ id: 2, attributes: { href: '/ada' } }],
    },
  }
  let shown = (id: number) => id == 2
  scrub(snapshot, shown)
  scrub(changed, shown)
  equal(snapshot.data.node.attributes, { title: '*** ********', class: 'Desk' })
  equal(snapshot.data.node.childNodes[0].attributes, {
    'aria-label': 'Sign up',
    value: '*********',
  })
  equal(changed.data.adds[0].node.attributes['data-view'], '*'.repeat(25))
  equal(changed.data.attributes[0].attributes.href, '/ada')
})

test('a replay drops what its frame cannot load or run, and keeps the rest', () => {
  let changed = {
    type: 3,
    data: {
      source: 0,
      adds: [{
        node: {
          id: 3,
          attributes: <Record<string, unknown>> {
            href: '/ada',
            srcset: '*** **',
            onclick: 'go()',
            rel: 'preload',
          },
        },
      }],
      attributes: [{
        id: 2,
        attributes: <Record<string, unknown>> {
          src: 'blob:https://yaks.app/1',
          content: '***',
        },
      }],
    },
  }
  inert(changed)
  equal(changed.data.adds[0].node.attributes, { href: '/ada' })
  equal(changed.data.attributes[0].attributes, { src: null, content: null })
})

test('a tab is recorded unless it declines, is driven, framed or skipped', () => {
  let win = (
    over: Record<string, unknown> = {},
    nav: Record<string, unknown> = {},
  ) => {
    let self = {}
    return {
      top: self,
      self,
      navigator: { webdriver: false, ...nav } as unknown as Navigator,
      location: { pathname: '/', origin: 'https://y.test' },
      ...over,
    }
  }
  let gate = { skip: ['/admin'], to: 'https://y.test/api/replay' }
  equal(recorded(gate, win()), true)
  equal(recorded(gate, win({}, { doNotTrack: '1' })), false)
  equal(recorded(gate, win({}, { globalPrivacyControl: true })), false)
  equal(recorded(gate, win({ doNotTrack: '1' })), false)
  equal(recorded(gate, win({}, { webdriver: true })), false)
  equal(recorded(gate, win({ top: {} })), false)
  let at = (pathname: string, origin = 'https://y.test') =>
    recorded(gate, win({ location: { pathname, origin } }))
  equal(at('/admin'), false)
  equal(at('/', 'https://ada.y.test'), false, "another host than the door's")
  equal(skipped('/admin/replays', ['/admin']), true)
})

test('a tab is sampled once and keeps its answer', () => {
  let kept = new Map<string, string>()
  let store = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  }
  let first = tabOf(() => store, 0.5, () => 0.9, () => SESSION)
  equal(first, { session: SESSION, on: false })
  equal(tabOf(() => store, 1, () => 0, () => VIEW), first)
  let refused = () => {
    throw new Error('denied')
  }
  equal(tabOf(refused, 1), null)
})
