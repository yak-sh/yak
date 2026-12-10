import { storage } from '@yaks/durable-object'
import { effectDoc } from '@yaks/effects'
import { fileDoc } from '@yaks/file/vocab'
import { type Bundle, type Comp, graph, identityEid } from '@yaks/graph'
import { modelDoc } from '@yaks/model'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { sessionDoc } from '@yaks/session/vocab'
import { sessionDerived } from '@yaks/session/status'
import { equal, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { durable } from '../durable-object/testing.ts'
import { sessionAccess } from './app-session-access.ts'
import apps from './vocab/apps.vocab.json' with { type: 'json' }

let vocab = loadVocab([
  sessionDoc,
  toolsDoc,
  modelDoc,
  fileDoc,
  effectDoc,
  provenanceDoc,
  pick(apps as VocabDoc, ['session_access']),
])
let M = identityEid('model', ['fake'])

// A transcript an app's builder ran, listed by its source to a person in the
// app's Durable Object, where workerd refuses an expression past 100 deep:
// each entry its status reads is screened as the person sees it, through the
// transcript it belongs to (bug 8e1fd922).
test("a person lists an app's transcripts by their source with their status", () => {
  let s = storage(durable(), vocab, { derived: sessionDerived(vocab) })
  s.install()
  let g = graph({
    storage: s,
    vocab,
    plugins: [sessionAccess('app', () => undefined)],
  })
  let entry = (eid: string, seq: number, rest: Record<string, Comp>) => ({
    ...rest,
    entity: { eid },
    entry: { session: 'run', seq },
  })
  g.apply([
    { entity: { eid: 'ada' }, session: {} },
    { entity: { eid: 'book' }, session: {} },
    { entity: { eid: M }, model: { name: 'fake' } },
    { entity: { eid: 'run' }, session: { source: 'book' } },
    { entity: { eid: 'hers' }, session: {}, session_access: { reader: 'ada' } },
  ], { trusted: true })
  g.apply([
    entry('ask', 1, { content: { body: 'draw' }, using: { model: M } }),
    entry('said', 2, { content: { body: 'done' }, output: { source: 'run' } }),
  ], { trusted: true })
  let rows = g.read('.session.source=book&?session', {
    person: 'ada',
    browsers: ['tab'],
  }) as Bundle[]
  equal(rows.map((b) => [b.entity.eid, typeof (b.session as Comp).status]), [
    ['run', 'string'],
  ])
})
