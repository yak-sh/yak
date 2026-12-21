import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { relayWork } from './connected-work.ts'

let work = {
  id: mint(),
  conversation: mint(),
  target: mint(),
  agent: 'Claude',
  app: 'personal/synth',
  summary: 'Writing app files…',
  started: '2026-12-20T23:27:55.000Z',
}

let answering = (status: number, body: unknown): typeof fetch => () =>
  Promise.resolve(Response.json(body, { status }))

let failure = (machine: typeof fetch) =>
  relayWork(machine, work).then(() => undefined, (e: Error) => e.message)

test("a machine's refusal of connector activity carries its own words", async () => {
  equal(
    await failure(answering(400, { error: 'Invalid activity observation' })),
    'The machine did not keep connector activity (400): Invalid activity observation',
  )
  equal(
    await failure(
      answering(400, {
        error: 'Refused',
        message: 'request body was interrupted',
      }),
    ),
    'The machine did not keep connector activity (400): Refused: request body was interrupted',
  )
})

test('a machine that is away, or closes the door, is not a failure', async () => {
  equal(
    await failure(
      answering(502, { error: { code: 'unreached', message: 'x' } }),
    ),
    undefined,
  )
  equal(await failure(answering(403, {})), undefined)
  equal(await failure(answering(200, { session: mint() })), undefined)
})
