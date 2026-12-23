import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { audit, recorded } from './action.ts'

let reports: Bundle[][] = []
let env = {
  ERRORS: {
    send: (rows: Bundle[]) => Promise.resolve(void reports.push(rows)),
  },
} as unknown as Parameters<typeof within>[0]
let down = () => Promise.reject(Error('audit storage unavailable'))

test('an audit outage reports its cause and lets the action continue', async () => {
  let continued = false
  await within(env, { request: 'admin audit proof' }, async () => {
    await audit(down, { person: crypto.randomUUID() }, {
      operation: 'move',
      store: 'checks/notes',
    })
    continued = true
  })
  equal(continued, true)
  equal(reports.length, 1)
  equal(
    (reports[0][0].exception as { value: string }).value.includes(
      'audit storage unavailable',
    ),
    true,
  )
})

test('a read that must be recorded learns whether the record was written', async () => {
  let who = { person: crypto.randomUUID() }
  let action = { operation: 'connections_inspect' }
  await within(env, { request: 'admin audit proof' }, async () => {
    equal(await recorded(down, who, action), false)
    equal(await recorded(() => Promise.resolve(), who, action), true)
  })
})
