// One session raising something with the people who may answer it.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { kernelDoc } from '@yaks/kernel/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import {
  answer,
  answered,
  copyOf,
  type Escalating,
  ESCALATION,
  escalationOf,
  openFrom,
  raise,
} from './escalate.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  personaDoc,
  modelDoc,
  sessionDoc,
  toolsDoc,
  taskDoc,
  projectDoc,
])
let host: Escalating = {
  by: 'team',
  at: (person) => Promise.resolve(`${person}-talk`),
  name: (person) => Promise.resolve(person),
  role: () => 'who may answer it',
}
let both = () => Promise.resolve([{ person: 'ada' }, { person: 'bo' }])
let fresh = async () => {
  let g = graph({ storage: ram(vocab), vocab })
  await g.apply([
    ...['guest', 'ada-talk', 'bo-talk'].map((eid) => ({
      entity: { eid },
      session: {},
    })),
    ...['ada', 'bo'].map((eid) => ({ entity: { eid }, person: {} })),
    { entity: { eid: 'team' }, project: {} },
  ])
  let ask = (say: string, raised: string = crypto.randomUUID()) =>
    raise(g, host, { raised, from: 'guest', say }, both)
  let decide = (person: string, raised: string, choice: string) =>
    g.apply([{
      entity: { eid: copyOf(raised, person) },
      decided: { choice, by: person },
    }], { trusted: true })
  let notes = async (session: string) =>
    (await g.read(line`.entry.session=${session}&.notice&*`))
      .map((b: Bundle) => String((b.content as Comp).body))
  return { g, ask, decide, notes }
}

test('a session has one escalation open, and more is added to every copy', async () => {
  let { g, ask, decide, notes } = await fresh()
  let { escalation } = await ask('Asks for a refund.')
  await decide('ada', escalation, ESCALATION.take)
  assertEquals(await ask('Asks again.'), {
    escalation,
    folded: 2,
    full: false,
  })
  assertEquals(
    (await openFrom(g, 'guest')).map((b) => (b.doc as Comp).body),
    Array(2).fill('Asks for a refund.\n\nAsks again.'),
  )
  assert((await notes('ada-talk'))[0].endsWith('Asks again.'))
  assertEquals(await notes('bo-talk'), [])
})

test('taking it up gives the host its words; the first answer closes it for all', async () => {
  let { g, ask, decide, notes } = await fresh()
  let { escalation } = await ask('Asks for a refund.')
  let eid = copyOf(escalation, 'ada')
  assertEquals(await answered(g, host, eid), undefined)
  await decide('ada', escalation, 'Only half.')
  let up = await answered(g, host, eid)
  assertEquals([up?.person, up?.say, up?.answer], [
    'ada',
    'Asks for a refund.',
    'Only half.',
  ])
  let [mine, theirs] = await g.get([eid, copyOf(escalation, 'bo')])
  await answer(g, host, mine!, { say: 'Half, today.' })
  let rows = await g.get([eid, copyOf(escalation, 'bo')])
  assertEquals(rows.map((b) => escalationOf(b)?.answered_by), ['ada', 'ada'])
  assertEquals(rows.map((b) => !!b?.cancelled), [false, true])
  assert((await notes('guest'))[0].endsWith('Half, today.'))
  await assertRejects(() => answer(g, host, theirs!, { say: 'All.' }), Stale)
})

test('letting it go closes it for everyone and tells the session that raised it', async () => {
  let { g, ask, decide, notes } = await fresh()
  let { escalation } = await ask('Asks for a refund.')
  await decide('bo', escalation, ESCALATION.leave)
  assertEquals(
    await answered(g, host, copyOf(escalation, 'bo')),
    undefined,
  )
  assertEquals(await openFrom(g, 'guest'), [])
  assert((await notes('guest'))[0].includes('They let it go'))
})
