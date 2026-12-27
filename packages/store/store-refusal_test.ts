import { assertEquals } from '@std/assert'
import { storeRefusal } from './store-refusal.ts'

let store = () => {
  let at = 0, starts = 0
  let reports: string[] = []
  let refusal = storeRefusal({
    now: () => at,
    restart: () => 5,
    forget: () => void starts++,
    name: () => 'ada/notes',
    report: (_error, store) => void reports.push(store),
  })
  return {
    refusal,
    reports,
    starts: () => starts,
    to: (now: number) => at = now,
  }
}

Deno.test('a schema that refused is answered and waits for fixed code', async () => {
  let { refusal, reports, starts, to } = store()
  refusal.failed(new Error('index creation failed'))
  to(100)
  refusal.retry()
  assertEquals([refusal.waits(), starts(), reports], [false, 0, ['ada/notes']])
  let answer = refusal.answer()
  assertEquals(answer.status, 503)
  assertEquals((await answer.json()).message, 'index creation failed')
})

Deno.test('a start the runtime failed is tried once its hold is over', () => {
  let { refusal, starts, to } = store()
  refusal.failed(Object.assign(new Error('overloaded'), { overloaded: true }))
  refusal.retry()
  assertEquals([refusal.waits(), starts()], [true, 0])
  to(5)
  refusal.retry()
  refusal.retry()
  assertEquals([refusal.waits(), starts()], [false, 1])
  refusal.clear()
  assertEquals(refusal.why(), null)
})
