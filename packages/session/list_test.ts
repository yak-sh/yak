import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { BEST } from '@yaks/graph/tools'
import { human } from '@yaks/id'
import { PROVIDER } from '@yaks/model'
import { answerOf, toolEid } from '@yaks/tools'
import { compose } from '@yaks/cli/host'

let host = (...plugins: string[]) =>
  compose({
    db: ':memory:',
    plugins: [
      '@yaks/kernel',
      '@yaks/id',
      '@yaks/edge',
      '@yaks/doc',
      '@yaks/task',
      '@yaks/session',
      '@yaks/provenance',
      '@yaks/model',
      ...plugins,
    ],
  }, ['graph'])

test('session_list includes the machine room seen by the queued sessions', async () => {
  let h = await host('@yaks/effects')
  try {
    let sessions = [mint(), mint(), mint()]
    let requests = sessions.map(() => mint())
    let provider = identityEid(PROVIDER, ['fake'])
    await h.graph.apply([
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
    await h.graph.apply(
      requests.map((target, i) => ({
        entity: { eid: mint() },
        effect: {
          target,
          handler: 'spawn_start',
          state: 'pending',
          at: new Date(i).toISOString(),
          ...i == 0 ? { waiting } : {},
        },
      })),
      { trusted: true },
    )
    let id = mint()
    let rows = answerOf(
      await h.runner.read({
        entity: { eid: id },
        call: { to: toolEid('session_list'), args: {} },
      }),
      id,
    ) as Bundle[]
    let ids = sessions.map((eid) =>
      human()(rows.find((b) => b.entity.eid == eid)!)
    )
    let note = String(
      (rows.find((b) => b.entity.eid == '$said')?.content as Comp)?.body,
    )
    assert(note.includes(waiting), note)
    assert(ids.slice(0, 2).every((s) => note.includes(s)), note)
    assert(!note.includes(ids[2]), note)
  } finally {
    await h.close()
  }
})

test('session_list answers a page of live sessions, newest first, and says how to read on', async () => {
  let h = await host()
  try {
    let live = (n: number): Bundle[] => [
      { entity: { eid: `s${n}` }, session: { id: `s${n}` } },
      {
        entity: { eid: mint() },
        entry: { session: `s${n}`, seq: 1 },
        content: { body: 'go' },
      },
    ]
    for (let n = 0; n < BEST + 2; n++) await h.graph.apply(live(n))
    await h.graph.apply([{
      entity: { eid: 'over' },
      session: { id: 'over', ended: true },
    }])
    let list = async (args: Record<string, unknown> = {}) => {
      let id = mint()
      let rows = answerOf(
        await h.runner.call({
          entity: { eid: id },
          call: { to: toolEid('session_list'), args },
        }),
        id,
      ) as Bundle[]
      return {
        ids: rows.map((b) => b.entity.eid).filter((e) => e != '$said'),
        said: (rows.find((b) => b.entity.eid == '$said')?.content as Comp)
          ?.body as string | undefined,
      }
    }
    let page = await list()
    assertEquals(page.ids.length, BEST)
    let at = async (id: string) =>
      ((await h.graph.get([id]))[0].created as Comp).at as string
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
  } finally {
    await h.close()
  }
})
