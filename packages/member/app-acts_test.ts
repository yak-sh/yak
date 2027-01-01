// An open app's visitor can't store a row that makes the store act as itself:
// what such a row sets off is written, sent, read or spent with no floor asked.
// They still call the app's own commands.
import { type Comp, graph, signed } from '@yaks/graph'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools/result'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { appGuard } from './app-authority.ts'
import { Denied, memberDoc, memberKeywords } from './mod.ts'

let APP = crypto.randomUUID()
let ADA = crypto.randomUUID(), BEN = crypto.randomUUID()
let TAB = crypto.randomUUID()
let text = { type: 'string' } as const
let ref = { type: 'string', ref: 'entity', death: 'keep' } as const
let ACTING = [
  'form',
  'question',
  'build',
  'built',
  'output',
  'result',
  'agent_step',
  'watch',
  'hearing',
  'decision',
  'work_review_handoff',
  'refund_request',
  'refund_retry',
  'lease',
  'price',
]
let words: VocabDoc = {
  $defs: {
    ...Object.fromEntries(
      [...ACTING, 'note'].map((name) => [name, {
        component: true,
        type: 'object' as const,
        properties: { says: text },
      }]),
    ),
    call: {
      component: true,
      type: 'object',
      properties: { to: ref, source: ref },
    },
    session: { component: true, type: 'object', properties: { source: ref } },
  },
}
let vocab = loadVocab([memberDoc, provenanceDoc, words], [memberKeywords])

// One open app's store, whose owner is Ada. `visit` is a visitor's own copy,
// where the door makes them its editor.
let store = (manifest: VocabDoc = {}, visit = false) => {
  let g = graph({ storage: ram(vocab), vocab })
  g.apply([{ entity: { eid: APP }, access: { mode: 'open' } }], {
    trusted: true,
  })
  g.use(appGuard(APP, vocab, manifest, {
    level: (who) => who == ADA ? 'owner' : visit ? 'editor' : null,
    commands: () => ['think'],
  }, visit))
  return (
    actor: { by?: string; via?: string },
    comps: Record<string, Comp>,
  ) => {
    let eid = crypto.randomUUID()
    try {
      g.apply(signed([{ entity: { eid }, ...comps }], actor))
      return eid
    } catch (error) {
      if (error instanceof Denied) return 'denied'
      throw error
    }
  }
}
let VISITORS = {
  'signed out': { via: TAB },
  'with no seat': { by: BEN, via: TAB },
}
let taken = (answer: string) => answer != 'denied'

for (let [who, visitor] of Object.entries(VISITORS)) {
  let open = store(), copy = store({}, true)
  test(`a visitor ${who} stores no row the store acts on`, () => {
    equal(ACTING.filter((w) => taken(open(visitor, { [w]: {} }))), [])
    equal(ACTING.filter((w) => taken(copy(visitor, { [w]: {} }))), [])
    equal(taken(open(visitor, { note: {} })), true)
    equal(ACTING.filter((w) => !taken(open({ by: ADA }, { [w]: {} }))), [])
  })

  let calls = store(), copied = store({}, true)
  test(`a visitor ${who} calls the app's commands and no other tool`, () => {
    let call = (name: string) => ({ call: { to: toolEid(name) } })
    for (let write of [calls, copied]) {
      equal(taken(write(visitor, call('think'))), true)
      equal(taken(write(visitor, call('mail_send'))), false)
      equal(taken(write(visitor, call('builder_model'))), false)
    }
    equal(taken(calls({ by: ADA }, call('mail_send'))), true)
  })

  let sources = store()
  let theirs = sources({ by: ADA }, { build: {} })
  let own = sources(visitor, { note: {} })
  test(`a visitor ${who} answers no row of another's`, () => {
    for (let word of ['call', 'session']) {
      equal(taken(sources(visitor, { [word]: { source: theirs } })), false)
      equal(taken(sources(visitor, { [word]: { source: own } })), true)
    }
  })
}

let quiz = store({ $defs: { question: { component: true } } })
test("an app's own word of the same name keeps its own rules", () => {
  equal(taken(quiz({ via: TAB }, { question: {} })), true)
})
