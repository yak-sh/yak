// A sign-in through a broker that will not start one.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { BrokerError, brokerKey } from '@yaks/connections'
import type { Bundle } from '@yaks/graph'
import { refused as theirs, within } from '@yaks/workerd/defects'
import { comp } from './connection-reads.ts'
import { setup } from './desk_fixture_test.ts'

test("a sign-in Nango won't start is said plainly, and is reported as ours", async () => {
  let s = await setup()
  await s.at.apply([
    brokerKey('nango', 'nk'),
    { entity: { eid: s.person }, email: { address: 'ada@example.com' } },
  ])
  // Nango refuses to start a session, as for an integration it has no
  // configuration of.
  let real = globalThis.fetch
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(
      new Request(input, init).url.endsWith('/connect/sessions')
        ? Response.json({ error: { code: 'invalid_body' } }, { status: 400 })
        : Response.json({}),
    )
  using _ = { [Symbol.dispose]: () => void (globalThis.fetch = real) }
  let reported: Bundle[][] = []
  let ERRORS = {
    send: (rows: Bundle[]) => Promise.resolve(void reported.push(rows)),
  }
  let said = await within(
    { ERRORS },
    {},
    () => s.post({ do: 'add', integration: 'gmail' }),
  )
  // The queue also receives health rows from successful Nango calls.
  // The answer names the failure occurrence, not the first row sent.
  let occurrences = reported.flat().filter((row) => row.error)
  assertEquals(occurrences.length, 1)
  let [occurrence] = occurrences
  assertStringIncludes(
    String(comp(occurrence, 'exception').value),
    'Nango refused POST /connect/sessions: 400',
  )
  assertEquals(said, {
    say: 'The sign-in could not start. We’ve been told and are fixing it.',
    no: true,
    filed: occurrence.entity.eid,
  })
  assertEquals(theirs(new BrokerError(400, 'Nango refused')), false)
})
