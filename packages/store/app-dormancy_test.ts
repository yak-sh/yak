import { assertEquals } from '@std/assert'
import { dormancy } from './app-dormancy.ts'

let store = (kept: Record<string, unknown> = {}) => {
  let log: string[] = []
  let made = () =>
    dormancy({
      storage: () => ({
        get: (key) => Promise.resolve(kept[key]),
        put: (key, value) => Promise.resolve(void (kept[key] = value)),
      }),
      clear: () => Promise.resolve(void log.push('clear')),
      pages: () => [{ close: (_code, why) => void log.push(why) }],
    })
  return { made, kept, log }
}

Deno.test('a store put to sleep is asleep in its next incarnation', async () => {
  let { made, log } = store()
  let first = made()
  assertEquals(await first.awake(), true)
  await first.sleep()
  assertEquals(first.awake(), false)
  assertEquals(log, ['clear', 'trashed'])
  assertEquals(await made().awake(), false)
})

Deno.test('a mover let into a sleeping store is let out again', async () => {
  let { made, kept } = store({ dormant: true })
  let sleeping = made()
  await sleeping.awake()
  await sleeping.letIn()
  let next = made()
  assertEquals([await next.awake(), next.moving()], [false, true])
  await next.letOut()
  assertEquals([next.moving(), kept.moving], [false, false])
})

Deno.test('a revived store arms its wake only once it has started', async () => {
  let { made, log } = store({ dormant: true })
  let one = made()
  await one.awake()
  log.length = 0
  let host = {
    activate: () => void log.push('activate'),
    start: () => void log.push(`start ${one.asleep()}`),
    arm: () => Promise.resolve(log.push('arm')),
  }
  assertEquals(
    (await one.revive({ ...host, start: () => (host.start(), undefined) }))
      .status,
    200,
  )
  assertEquals(log, ['activate', 'start false', 'arm'])
  let no = new Response(null, { status: 503 })
  assertEquals(await one.revive({ ...host, start: () => no }), no)
  assertEquals(log.at(-1), 'activate')
})
