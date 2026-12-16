import type { Bundle, Comp } from '@yaks/graph'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { clock, equal, ok, test } from '@yaks/testing'
import { mem } from '../sqlite/testing.ts'
import { connectedStanding } from './connected-standing.ts'
import { sessionDerived } from './status.ts'
import { ids, locked, pages, seed, store } from './testing.ts'
import { runs } from './tools.ts'

let now = Date.parse('2026-12-16T16:42:00.000Z')
let iso = (ms: number) => new Date(now + ms).toISOString()
let work = (
  eid: string,
  over: Comp,
  text = 'Updated the simulator and opened a preview.',
): Bundle => ({
  entity: { eid },
  session: { id: eid },
  connected_work: {
    person: ids.ada,
    agent: 'Astra',
    app: 'ada/simulator',
    started: iso(-60_000),
    ...over,
  },
  brief: { text },
})

let s = store()
seed(s, { entity: { eid: ids.run1 }, session: { operator: true } })
seed(
  s,
  work('current', {}),
  work('finished', { started: iso(-120_000), finished: iso(-90_000) }),
  work('connection', { scope: 'connection', app: 'ada/timer' }),
  work('other', { person: ids.bo, app: 'bo/private' }),
  work('older', { started: iso(-25 * 60 * 60_000), app: 'ada/older' }),
)
let g = locked(s)
let context = async (session: string, person?: string) => {
  let tools = runs({ vocab: pages, config: { person }, clock: clock(now) })
  let rows = await tools.session_context!({
    entity: { eid: 'call' },
    call: { args: { session } },
  }, g)
  return String(((rows as Bundle[])[1].content as Comp).body)
}

test('an operator sees its configured person’s recent work, tool standing and progress', async () => {
  let said = await context(ids.run1, ids.ada)
  ok(said.includes('## Recent connected work'))
  ok(said.includes('Astra — ada/simulator — tool running'))
  ok(said.includes('Astra — ada/simulator — last tool finished'))
  ok(said.includes('Astra — ada/timer — connection activity — tool running'))
  ok(said.includes('Updated the simulator and opened a preview.'))
  ok(!said.includes('bo/private') && !said.includes('ada/older'))
  for (
    let body of [await context(ids.run2, ids.ada), await context(ids.run1)]
  ) {
    ok(!body.includes('## Recent connected work'))
  }
})

test('the age of an unfinished call determines whether it is still observed running', () => {
  let started = iso(-60_000)
  let row = { started, finished: iso(-120_000) }
  equal(connectedStanding(row, now), 'running')
  equal(connectedStanding(row, now + 4 * 60_000), 'unknown')
  equal(connectedStanding({ ...row, finished: iso(-20_000) }, now), 'finished')
})

let sqlite = storage(mem(), pages, { derived: sessionDerived(pages) })
sqlite.install()
let disk = graph({ storage: sqlite, vocab: pages })
await disk.apply([
  { entity: { eid: ids.ada }, person: { name: 'Ada' } },
  work('unanswered-old', { started: '2000-01-01T00:00:00.000Z' }),
  work('answered-old', {
    started: '2000-01-01T00:00:00.000Z',
    finished: '2000-01-01T00:00:00.000Z',
  }),
], { trusted: true })

test('a graph query reads work, progress and computed tool standing together', async () => {
  let rows = await disk.read(
    '.connected_work.person=ada .fields=connected_work,brief.text',
  )
  equal(
    Object.fromEntries(rows.map((b) => [
      b.entity.eid,
      [(b.connected_work as Comp).status, (b.brief as Comp).text],
    ])),
    {
      'answered-old': [
        'finished',
        'Updated the simulator and opened a preview.',
      ],
      'unanswered-old': [
        'unknown',
        'Updated the simulator and opened a preview.',
      ],
    },
  )
})
