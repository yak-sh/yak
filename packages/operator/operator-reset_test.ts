// A space's Operator's storage emptied, and its object restored.
import { col, select, table } from '@yaks/sql'
import { equal, test } from '@yaks/testing'
import { redone } from '@yaks/workerd/defects'
import { restarting } from '@yaks/workerd/worker-version'
import { asked, state } from '../durable-object/testing.ts'
import { emptied, recovery, wipedAnswer } from './operator-reset.ts'

let ctx = state()
ctx.storage.sql.exec('create table entity (eid text)')
await ctx.storage.setAlarm(Date.now())

test('a wiped object keeps no alarm or table, and restarts once answered', async () => {
  let failed: boolean[] = [], abort = ctx.abort
  ctx.abort = (why?: string) => {
    failed.push(redone(new Error(why), () => restarting(ctx)))
    abort()
  }
  let answer = await wipedAnswer(ctx, () => emptied(ctx.storage))
  equal(ctx.pitr.aborts, 0)
  equal(await answer.json(), { ok: true })
  let tables = asked(
    ctx.storage,
    select({ cols: [col('name')], from: table('sqlite_master') }),
  ).map((r) => String(r.name)).filter((n) => !/^(_cf_|sqlite_)/.test(n))
  equal([await ctx.storage.getAlarm(), tables, failed], [null, [], [true]])
})

test('a restored object is revived once its restart has reset it', async () => {
  let did: string[] = []
  let reset = new Error('reset')
  let door = recovery({
    send: (path) => (did.push(path), Promise.reject(reset)),
    revive: () => Promise.resolve(void did.push('revived')),
    report: () => {},
  })
  let failed = await door.consume(
    '/restart',
    (r) => Promise.resolve(r.status),
    { method: 'POST' },
  ).catch((e) => e)
  equal([failed, did], [reset, ['/restart', 'revived']])
})
