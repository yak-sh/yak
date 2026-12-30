import { equal, ok, test } from '@yaks/testing'
import { lit, select } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { channel, scope } from '@yaks/trace'
import { timedPass } from './schema_pass.ts'

// What a pass of `ms` on `db`, running one statement twice, reports.
let told = (db: ReturnType<typeof open>, ms: number) => {
  let errors: Error[] = [], at = [0, ms]
  let answer = timedPass(
    db,
    () => {
      for (let n of [41, 42]) db.query(select({ cols: [lit(n)] }))
      return 'done'
    },
    (e) => errors.push(e),
    { now: () => at.shift()! },
  )
  equal(answer, 'done')
  return errors
}

test('a slow schema pass names its statements, and a quick one says nothing', () => {
  let db = open(':memory:')
  equal(told(db, 4999), [])
  let [slow] = told(db, 150_000)
  equal([slow.name, slow.message], [
    'SlowSchema',
    'the schema pass took 150.0 s',
  ])
  let why = String((slow.cause as Error).message)
  ok(/over 2: select \?/i.test(why), why)
  ok(!why.includes('42'), why)
  equal(channel(db).active, false)

  // Inside traced work, whose channel its statements are told to.
  let traced = channel({})
  let stop = traced.subscribe(() => {})
  let [inside] = scope({ channel: traced }, () => told(db, 5000))
  stop()
  ok(/over 2: select/i.test(String((inside.cause as Error).message)))
  db.close()
})
