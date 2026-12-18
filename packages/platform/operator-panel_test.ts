// The panel's ticket: carried on every request, renewed once it is spent.
import { stub } from '@std/testing/mock'
import { equal, test } from '@yaks/testing'
import {
  appPath,
  fullChatAt,
  RENEW_EARLY,
  screenOf,
  ticketed,
} from './operator-panel.ts'

test('a turn carries a short summary and a page address', () => {
  let id = crypto.randomUUID()
  let summary = 'Watching'.repeat(80)
  equal(screenOf({ id, summary }), { id, summary: summary.slice(0, 240) })
  equal(screenOf({ id: '', summary }), undefined)
  equal(screenOf({ id, summary: {} }), undefined)
})

let until = 10_000
let panel = async (now: number, status = 200) => {
  let sent: string[] = [], spent: string[] = []
  let { fetch } = ticketed(
    't',
    until,
    () => spent.push(sent.length ? 'after' : 'before'),
    (_, init) => {
      sent.push(new Headers(init?.headers).get('authorization')!)
      return Promise.resolve(new Response(null, { status }))
    },
    () => now,
  )
  await fetch('https://yaks.app/x')
  return { sent, spent }
}

test('a ticket in its time rides as the bearer and asks for nothing', async () => {
  equal(await panel(0), { sent: ['Bearer t'], spent: [] })
})

test('a ticket is spent by the clock before a request, or by a 401 after it', async () => {
  equal((await panel(until * 1000 - RENEW_EARLY)).spent, ['before'])
  equal((await panel(0, 401)).spent, ['after'])
})

test('a panel mounted before the page reporter uses its fetch for later reads', async () => {
  let url = 'https://yaks.app/_operator-panel?talk=1'
  let interrupted = new TypeError('Load failed')
  let asked: unknown[] = [], observed: unknown[] = []
  let send: typeof fetch = (at) => {
    asked.push(at)
    return Promise.reject(interrupted)
  }
  let native = stub(globalThis, 'fetch', send)
  let panel = ticketed('t', until, () => {}, undefined, () => 0)
  // The reporter loads asynchronously and wraps fetch after the panel has
  // mounted. It needs to see the rejection before refresh reports it.
  native.restore()
  using _reporter = stub(globalThis, 'fetch', (at, init) => {
    observed.push([
      at,
      init?.credentials,
      new Headers(init?.headers).get('authorization'),
    ])
    return send(at, init)
  })
  let rejected = await panel.fetch(url).catch((error) => error)
  equal(asked, [url])
  equal(observed, [[url, 'omit', 'Bearer t']])
  equal(rejected === interrupted, true)
})

test('the full chat opens the app page the panel was on', () => {
  equal(appPath('https://a.yaks.app/recipes/', 'recipes'), '')
  equal(appPath('https://a.yaks.app/recipes/soup/?v=2', 'recipes'), 'soup/?v=2')
  equal(appPath('https://a.yaks.app/recipes//x', 'recipes'), undefined)
  equal(appPath('https://a.yaks.app/other/', 'recipes'), undefined)
  equal(
    fullChatAt('/a/operator?app=recipes', 'soup/'),
    '/a/operator?app=recipes&page=soup%2F',
  )
  equal(fullChatAt('/a/operator'), '/a/operator')
})
