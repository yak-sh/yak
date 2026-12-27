import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { atWork } from './at-work.ts'

let made = () => {
  let at = 0, billed: string[] = []
  let work = atWork({
    now: () => at,
    billed: (what, run) => (billed.push(what), run()),
  })
  return { work, billed, pass: (ms: number) => void (at += ms) }
}

test('rows count to the work that reads them, and to nobody outside one', async () => {
  let { work, billed, pass } = made()
  work.read(7)
  await work.run('GET /query', async () => {
    work.read(10)
    await work.run('alarm wakes', () => work.read(3))
    work.read(5)
    pass(20)
  }, { about: '.doc' })
  assertEquals(work.lately.during(0, 20).named, [
    'GET /query .doc 15 rows 20 ms',
    'alarm wakes 3 rows 0 ms',
  ])
  assertEquals(billed, ['GET /query', 'alarm wakes'])
  assertEquals(work.doing(), undefined)
})

test('work that fails has ended', async () => {
  let { work } = made(), one: ReturnType<typeof work.doing>
  await assertRejects(
    () =>
      work.run('POST /apply', () => {
        one = work.doing()
        throw new Error('refused')
      }, { entry: 'http other' }),
    Error,
    'refused',
  )
  assertEquals([one?.entry, one?.end], ['http other', 0])
})
