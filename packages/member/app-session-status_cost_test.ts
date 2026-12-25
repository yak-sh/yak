// A person reading one transcript's status pays for its newest turn, not for
// every transcript the store holds. The turn's shape was left-joined through
// the reader's scoped entity relation, which SQLite cannot flatten on the
// right of a LEFT JOIN, so each read materialized every entity the person
// may see: a printbound Store read 143,205 rows to answer one session's
// status (bug 49ea1c06).
import { archetypeDoc } from '@yaks/archetype/vocab'
import { effectDoc } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { provenanceDoc } from '@yaks/provenance'
import { line } from '@yaks/query'
import { sessionDoc } from '@yaks/session/vocab'
import { sessionDerived } from '@yaks/session/status'
import { storage } from '@yaks/sqlite'
import { equal, ok, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { stepping } from '../sqlite/testing.ts'
import { sessionAccess } from './app-session-access.ts'
import apps from '@yaks/platform/vocab/apps.vocab.json' with { type: 'json' }

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  effectDoc,
  archetypeDoc,
  pick(apps as VocabDoc, ['session_access']),
], [kernelKeywords])

let turn = (session: string, n: number) => [
  {
    entity: { eid: `${session}-said-${n}` },
    entry: { session, seq: 3 * n + 1 },
    content: { body: `words ${n}` },
  },
  {
    entity: { eid: `${session}-ask-${n}` },
    entry: { session, seq: 3 * n + 2 },
    ask: { through: `${session}-said-${n}` },
  },
  {
    entity: { eid: `${session}-reply-${n}` },
    entry: { session, seq: 3 * n + 3 },
    content: { body: `reply ${n}` },
    output: { source: `${session}-ask-${n}` },
  },
]

// What Ada's read of `chat`'s status costs beside `others` transcripts of
// hers, five turns each.
let cost = async (others: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({
    storage: s,
    vocab,
    plugins: [sessionAccess('app', () => undefined)],
  })
  let ids = Array.from({ length: others }, (_, i) => `t${i}`)
  await g.apply([
    { entity: { eid: 'ada' }, content: { body: 'ada' } },
    ...['chat', ...ids].map((eid) => ({
      entity: { eid },
      session: {},
      session_access: { reader: 'ada' },
    })),
  ], { trusted: true })
  for (let i = 0; i < ids.length; i += 50) {
    await g.apply(
      ids.slice(i, i + 50).flatMap((t) =>
        Array.from({ length: 5 }, (_, n) => turn(t, n)).flat()
      ),
      { trusted: true },
    )
  }
  await g.apply([0, 1, 2].flatMap((n) => turn('chat', n)), { trusted: true })
  let query = line`.entity.eid=chat&.fields=session.status`
  let as = { person: 'ada', browsers: ['tab'] }
  await g.read(query, as)
  let before = steps()
  let rows = await g.read(query, as)
  equal(rows.map((r) => r.session), [{ status: 'settled' }])
  return steps() - before
}

test("a person reads a session's status at the cost of its turn, not the store", async () => {
  let few = await cost(20), many = await cost(200)
  ok(
    many < few * 1.2,
    `${few} VM steps beside 20 transcripts, ${many} beside 200`,
  )
})
