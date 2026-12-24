import { compose } from '@yaks/cli/host'
import { type Comp, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { ACTIVITY_PATH, type Observation } from './connected-work.ts'
import { routes } from './routes.ts'
import { SAID, saidIn } from './said.ts'

let hosted = async () => {
  let person = mint(), visitor = mint()
  let { graph, me } = await compose({
    db: ':memory:',
    person,
    plugins: [
      '@yaks/kernel',
      '@yaks/doc',
      '@yaks/provenance',
      '@yaks/persona',
      '@yaks/session',
    ],
  }, ['graph'])
  await graph.apply([person, visitor].map((eid) => ({
    entity: { eid },
    person: {},
  })))
  let doors = routes({
    graph,
    config: { person },
    who: (req) => ({ by: req.headers.get('x-person') ?? undefined, via: me }),
  })
  let send = (
    payload: unknown,
    { path = ACTIVITY_PATH, by = person, origin = false, body }: {
      path?: string
      by?: string
      origin?: boolean
      body?: BodyInit
    } = {},
  ) =>
    doors.find((door) => door.path == path)!.handle(
      new Request(`http://localhost${path}`, {
        method: 'POST',
        headers: {
          'x-person': by,
          ...origin ? { origin: 'https://example.com' } : {},
        },
        body: body ?? JSON.stringify(payload),
      }),
    )
  return { person, visitor, graph, send }
}

let step = (patch: Partial<Observation> = {}): Observation => ({
  id: mint(),
  conversation: mint(),
  target: mint(),
  agent: 'ChatGPT',
  app: 'personal/synth',
  summary: 'Writing app files…',
  started: '2026-12-16T16:20:00.000Z',
  ...patch,
})

test('connected app progress joins the relayed conversation in a single graph read', async () => {
  let { person, graph, send } = await hosted()
  let seen = step()
  let eid = saidIn(seen.conversation)
  equal((await send(seen)).status, 200)
  equal(
    (await send({
      id: mint(),
      conversation: seen.conversation,
      client: seen.agent,
      words: 'Update the synth app.',
    }, { path: SAID })).status,
    200,
  )
  let finished = '2026-12-16T16:20:05.000Z'
  let done = { ...seen, finished, summary: 'Wrote app files' }
  await Promise.all([send(done), send(seen), send(done)])

  let [row, duplicate] = await graph.read(
    '.session .connected_work.app=personal/synth ?brief ?created',
  )
  equal(row.entity.eid, eid)
  equal(row.connected_work, {
    person,
    agent: 'ChatGPT',
    app: seen.app,
    target: seen.target,
    call: seen.id,
    started: seen.started,
    finished,
    status: 'finished',
  })
  equal(row.brief, { text: 'Wrote app files' })
  equal((row.created as Comp | undefined)?.by === person, false)
  equal(duplicate, undefined)
  equal((await graph.read(line`.entry.session=${eid}`)).length, 1)

  let latest = step({
    conversation: seen.conversation,
    started: '2026-12-16T16:21:00.000Z',
    summary: 'Previewing app…',
  })
  await Promise.all([send(latest), send(done)])
  let [current] = await graph.get([eid], [
    'connected_work.call',
    'connected_work.finished',
    'brief',
  ])
  let work = current.connected_work as { call: string; finished?: string }
  equal([work.call, work.finished], [latest.id, undefined])
  equal(current.brief, { text: 'Previewing app…' })
  let [before] = await graph.get([eid], ['connected_work', 'brief', 'updated'])
  equal((await send(done)).status, 200)
  equal((await send(latest)).status, 200)
  equal(
    (await graph.get([eid], ['connected_work', 'brief', 'updated']))[0],
    before,
  )
})

test('the activity door accepts valid observations from the machine owner', async () => {
  let { visitor, graph, send } = await hosted()
  let seen = step()
  equal((await send(seen, { by: visitor })).status, 403)
  equal((await send(seen, { origin: true })).status, 403)
  equal((await send({ ...seen, target: 'without-an-app' })).status, 400)
  equal(await graph.read('.connected_work'), [])
})

test('a refused observation says which field was wrong, or that its body did not arrive', async () => {
  let { graph, send } = await hosted()
  let said = async (sent: Promise<Response> | Response) => {
    let answer = await sent
    return [answer.status, (await answer.json()).error]
  }
  let refused = (why: string) => [400, `Invalid activity observation: ${why}`]
  let seen = step()
  equal(
    await said(send({ ...seen, target: 'x', finished: '2020-01-01' })),
    refused('target, finished'),
  )
  equal(await said(send(null)), refused('not an object'))
  equal(
    await said(send(seen, { body: '' })),
    refused('its body is not JSON (0 bytes)'),
  )
  let cut = new ReadableStream({
    start: (c) => c.error(new TypeError('gone')),
  })
  equal(
    await said(send(seen, { body: cut })),
    refused('its body could not be read (TypeError)'),
  )
  equal(await graph.read('.connected_work'), [])
})
