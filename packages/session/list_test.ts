import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { type Bundle, type Comp, graph, mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { BEST } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import { PROVIDER } from '@yaks/model'
import { toolEid } from '@yaks/tools'
import { modelDoc } from '@yaks/model'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import { sessionList } from './list.ts'
import { sessions as transcriptsPlugin } from './plugin.ts'
import { transcripts } from './testing.ts'

let vocab = loadVocab([provenanceDoc, sessionDoc, toolsDoc, modelDoc])
let world = () =>
  graph({
    vocab,
    storage: transcripts(vocab),
    plugins: [transcriptsPlugin()],
  })
let listed = async (
  g: ReturnType<typeof world>,
  args: Record<string, unknown> = {},
) =>
  await sessionList({
    entity: { eid: mint() },
    call: { to: toolEid('session_list'), args },
  }, g) as Bundle[]

test('session_list says what waits for capacity, and why', async () => {
  let g = world()
  let sessions = [mint(), mint(), mint()]
  let requests = sessions.map(() => mint())
  let provider = identityEid(PROVIDER, ['fake'])
  await g.apply([
    {
      entity: { eid: provider },
      provider: { name: 'fake', transport: 'process' },
    },
    ...sessions.flatMap((eid, i) => [
      {
        entity: { eid },
        session: { id: eid },
        ...i == 2 ? { native: {} } : {},
      },
      {
        entity: { eid: requests[i] },
        entry: { session: eid, seq: 1 },
        content: { body: 'go' },
        using: { provider },
      },
    ]),
  ])
  let waiting =
    'Waiting for machine room (3.0 GiB available, 0.25% memory pressure (PSI avg10))'
  let now = new Date().toISOString()
  await g.apply(
    sessions.slice(0, 2).map((eid) => ({
      entity: { eid },
      room_wait: {
        at: now,
        seen: now,
        lane: 'machine room',
        urgency: 3,
        reason: waiting,
      },
    })),
    { trusted: true },
  )
  let rows = await listed(g)
  let ids = sessions.map((eid) =>
    human(g.vocab)(rows.find((b) => b.entity.eid == eid)!)
  )
  let note = String(
    (rows.find((b) => b.entity.eid == '$said')?.content as Comp)?.body,
  )
  assert(note.includes(waiting), note)
  assert(ids.slice(0, 2).every((s) => note.includes(s)), note)
  assert(!note.includes(ids[2]), note)
})

test('session_list answers a page of live sessions, newest first, and says how to read on', async () => {
  let g = world()
  let live = (n: number): Bundle[] => [
    { entity: { eid: `s${n}` }, session: { id: `s${n}` } },
    {
      entity: { eid: mint() },
      entry: { session: `s${n}`, seq: 1 },
      content: { body: 'go' },
    },
  ]
  for (let n = 0; n < BEST + 2; n++) await g.apply(live(n))
  await g.apply([{
    entity: { eid: 'over' },
    session: { id: 'over', ended: true },
  }])
  let list = async (args: Record<string, unknown> = {}) => {
    let rows = await listed(g, args)
    return {
      ids: rows.map((b) => b.entity.eid).filter((e) => e != '$said'),
      said: (rows.find((b) => b.entity.eid == '$said')?.content as Comp)
        ?.body as string | undefined,
    }
  }
  let page = await list()
  assertEquals(page.ids.length, BEST)
  let at = async (id: string) =>
    ((await g.get([id]))[0].created as Comp).at as string
  let stamps = await Promise.all(page.ids.map(at))
  assertEquals(stamps, stamps.toSorted().toReversed())
  assert(page.said?.includes(`.after=${page.ids.at(-1)}`), page.said)

  let next = (said?: string) => said?.match(/`([^`]*\.after=[^`]*)`/)?.[1]
  let rest = await list({ query: next(page.said) })
  assertEquals(rest.ids.length, 2)
  assertEquals(rest.said, undefined)

  // Walking short pages reaches every live session once and then stops.
  let seen: string[] = []
  let query: string | undefined
  do {
    let step: Awaited<ReturnType<typeof list>> = await list({
      limit: 8,
      ...query ? { query } : {},
    })
    seen.push(...step.ids)
    query = next(step.said)
  } while (query && seen.length <= BEST + 2)
  assertEquals(seen.length, BEST + 2)
  assertEquals(new Set(seen).size, BEST + 2)

  assertEquals((await list({ limit: 2 })).ids.length, 2)
  let longer = await list({ limit: BEST + 2 })
  assertEquals(longer.ids.length, BEST + 2)
  assertEquals(longer.said, undefined)
  assert((await list({ query: '.session', limit: 99 })).ids.includes('over'))
})
