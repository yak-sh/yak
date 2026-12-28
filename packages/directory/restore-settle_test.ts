import type { Bundle, Comp } from '@yaks/graph'
import type { StoreAddress } from '@yaks/platform/restore'
import { line } from '@yaks/query'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { equal, ok, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools/result'
import { directoryDerived } from './directory-derived.ts'
import { owedAcross, settleAcross } from './restore-settle.ts'
import { stagedStore } from './restore-stores.ts'
import { vocab } from './restore_fixture_test.ts'

let CUT = Date.parse('2026-03-01T00:00:00Z'), NOW = CUT + 6 * 3_600_000
let iso = (at: number) => new Date(at).toISOString()

let store = async (rows: Bundle[]) => {
  let sql = open(':memory:')
  let options = { derived: directoryDerived }
  storage(sql, vocab, options).install()
  let g = stagedStore(sql, () => ({ vocab, options })).graph()
  await g.apply(rows, { trusted: true })
  return g
}
let run = (eid: string, handler: string, target: string, state: string) => ({
  entity: { eid },
  effect: {
    handler,
    target,
    state,
    kind: 'created',
    attempts: 0,
    at: iso(CUT),
  },
})

let app = await store([
  { entity: { eid: 'letter' } },
  run('owed', 'mail_post', 'letter', 'pending'),
  run('sent', 'mail_post', 'letter', 'done'),
  { entity: { eid: toolEid('model_ask') }, tool: { name: 'model_ask' } },
  { entity: { eid: 'call' }, call: { to: toolEid('model_ask'), args: {} } },
  { entity: { eid: 'call' }, execution: { by: 'letter' } },
  { entity: { eid: 'hourly' }, wake: { at: iso(CUT + 60_000), every: '1h' } },
  { entity: { eid: 'once' }, wake: { at: iso(CUT + 120_000) } },
  { entity: { eid: 'later' }, wake: { at: iso(NOW + 60_000) } },
])
let directory = await store([
  { entity: { eid: 'space' }, space: { slug: 'team', store: 'team' } },
  ...[
    { eid: 'live', worker: 'script', fence: 'deploying' },
    { eid: 'plain', worker: '' },
  ].map(({ eid, ...more }) => ({
    entity: { eid },
    app: {
      space: 'space',
      slug: eid,
      version: 1,
      access: 'private',
      source: `${eid}-release`,
      ...more,
    },
  })),
  { entity: { eid: 'live' }, eids: { filter: 'a'.repeat(64), inline: '' } },
  {
    entity: { eid: 'db' },
    binding: { app: 'live', name: 'DB', type: 'd1', id: 'old', resource: 'r' },
  },
])
let stores = [
  [{ kind: 'directory', handle: 'yak/platform' }, directory],
  [{ kind: 'app', handle: 'team/live', app: 'live' }, app],
] as [StoreAddress, typeof app][]

let filtered = (await directory.read(line`.eids`)).length
let owed = await owedAcross(stores, NOW)
let listed = [...owed.values()].flat().map(({ kind, eid }) => [kind, eid])
let before = await app.read(line`.effect.state=pending`)
await settleAcross(stores, owed, NOW)
let row = async (eid: string, g = app) => (await g.get([eid]))[0]
let at = async (eid: string) => ((await row(eid)).wake as Comp).at

test('what was owed at the cut is listed before anything changes', () => {
  equal(listed, [
    ['effect', 'owed'],
    ['call', 'call'],
    ['wake', 'hourly'],
    ['wake', 'once'],
  ])
  equal(before.length, 1)
})

test('no owed run is left for a worker to take, and finished ones stand', async () => {
  equal(await app.read(line`.effect.state=pending`), [])
  let { state, error } = (await row('owed')).effect as Comp
  equal(state, 'failed')
  ok(String(error).includes('Check before running it again'))
  equal(((await row('sent')).effect as Comp).state, 'done')
})

test('an open call answers that it was cut off', async () => {
  ok((await row('call')).interrupted)
  equal((await app.read(line`.result.call=call`)).length, 1)
})

test('a wake that came due while the source ran does not fire again', async () => {
  equal(await at('hourly'), iso(NOW + 60_000))
  equal(await at('once') ?? null, null)
  equal(await at('later'), iso(NOW + 60_000))
})

test('a filter older than its store’s copy rules nothing out', async () => {
  equal(filtered, 1)
  equal(await directory.read(line`.eids`), [])
})

test('the directory remakes lost workers and forgets the old account', async () => {
  let remakes = await directory.read(line`.release_remake`)
  equal(
    remakes.map((r) => {
      let { app, source, lost } = r.release_remake as Comp
      return [app, source, lost]
    }),
    [['live', 'live-release', true]],
  )
  let live = await row('live', directory)
  equal((live.app as Comp).fence ?? null, null)
  equal((live.store_alarm as Comp).at, iso(NOW + 60_000))
  equal(((await row('db', directory)).binding as Comp).id, '')
})
