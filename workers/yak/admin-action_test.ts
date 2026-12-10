import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { audit, recorded } from './admin-action.ts'
import { within } from '@yaks/workerd/defects'
import type { Env } from './env.ts'

let reports: Bundle[][] = []
let env = {
  STORE: {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: () => Promise.reject(Error('audit storage unavailable')),
    }),
  },
  ERRORS: {
    send: (rows: Bundle[]) => Promise.resolve(void reports.push(rows)),
  },
} as unknown as Env

test('an audit outage reports its cause and lets the action continue', async () => {
  let continued = false
  await within(env, { request: 'admin audit proof' }, async () => {
    await audit(env, { person: crypto.randomUUID(), role: 'owner' }, {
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

test('a read that must be recorded learns the record failed', async () => {
  let who = { person: crypto.randomUUID(), role: 'owner' as const }
  await within(env, { request: 'admin audit proof' }, async () => {
    equal(await recorded(env, who, { operation: 'connections_inspect' }), false)
  })
})
