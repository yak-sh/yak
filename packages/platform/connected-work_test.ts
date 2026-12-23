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

// The wait between tries, which a test does not sit through.
let nowait = () => 0

let answering = (status: number, body: unknown): typeof fetch => () =>
  Promise.resolve(Response.json(body, { status }))

let failure = (machine: typeof fetch) =>
  relayWork(machine, work, nowait).then(
    () => undefined,
    (e: Error) => e.message,
  )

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

test('a relay cut short by a restart is sent again and then lands', async () => {
  let bodies: string[] = []
  let restarting: typeof fetch = (_, init) => {
    bodies.push(String(init?.body))
    return Promise.resolve(
      bodies.length == 1
        ? Response.json(
          { error: 'Refused', message: 'request body was interrupted' },
          { status: 400 },
        )
        : Response.json({ session: mint() }),
    )
  }
  equal(await failure(restarting), undefined)
  equal(bodies.length, 2)
  equal(bodies[0], bodies[1])
})

test('a relay that is refused on every try gives up after the last one', async () => {
  let tries = 0
  let refusing: typeof fetch = () => {
    tries++
    return Promise.resolve(
      Response.json(
        { error: 'Refused', message: 'request body was interrupted' },
        { status: 400 },
      ),
    )
  }
  equal(
    await failure(refusing),
    'The machine did not keep connector activity (400): Refused: request body was interrupted',
  )
  equal(tries, 4)
})
