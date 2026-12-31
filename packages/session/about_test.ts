// A part described in plain words is found in the code, and what was said
// behind it is told apart from what only shares its commit.
import { type Bundle, graph } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { edgeDoc } from '@yaks/edge'
import { gitDoc } from '@yaks/git'
import type { Run } from '@yaks/git/land'
import type { Meaning } from '@yaks/host'
import { kernelDoc } from '@yaks/kernel/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { equal, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { about } from './about.ts'
import { before } from './before.ts'
import { sessionDoc } from './comp.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  edgeDoc,
  toolsDoc,
  personaDoc,
  taskDoc,
  sessionDoc,
  gitDoc,
])
let SMALL = 'a'.repeat(40), SWEEP = 'b'.repeat(40)
let said = (eid: string, seq: number, body: string): Bundle => ({
  entity: { eid },
  entry: { session: 's', seq },
  content: { body },
  $actor: { by: 'ada' },
})
let cites = (from: string, to: string): Bundle => ({
  entity: { eid: `${from}-${to}` },
  edge: { from, to },
  cites: {},
})
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  { entity: { eid: 'ada' }, person: {}, doc: { title: 'Ada' } },
  { entity: { eid: 's' }, session: { id: 's' } },
  { entity: { eid: SMALL }, commit: { message: 'small' } },
  { entity: { eid: SWEEP }, commit: { message: 'sweep' } },
], { trusted: true })
await g.apply([
  said('dot', 1, 'keep it a green dot'),
  said('negative', 2, 'that status is too negative'),
  said('other', 3, 'the footer is too tall'),
], { trusted: true, now: '2026-01-01T00:00:00.000Z' })
await g.apply([
  cites(SMALL, 'dot'),
  cites(SWEEP, 'negative'),
  cites(SWEEP, 'other'),
], { trusted: true })

// The status map is the second block of card.ts, and both commits wrote it.
let FILE = "import x\n\n// a card's status\nlet LABELS = {\n  saved: 1,\n}\n"
let git: Run = (args) => {
  let out = ''
  if (args.includes('--git-common-dir')) out = '/repo\n/repo/.git\n'
  else if (args.includes('--show-toplevel')) out = '/repo\n'
  else if (args[0] == 'ls-tree') out = 'card.ts\nfoot.ts\n'
  else if (args[0] == 'grep') out = 'HEAD:card.ts\x002\n'
  else if (args.includes('diff')) {
    out =
      '--- a/card.ts\n+++ b/card.ts\n@@ -5 +5 @@\n-  saved: 1,\n+  saved: 2,\n'
  } else if (args[0] == 'show' && args.includes('--numstat')) {
    out = `\0${SMALL}\n\n1\t1\tcard.ts\n\0${SWEEP}\n\n900\t0\tcard.ts\n`
  } else if (args[0] == 'show') out = FILE
  else if (args[0] == 'log') {
    out = args.includes('-L3,6:card.ts') || args.includes('-L5,5:card.ts')
      ? `${SMALL}\n${SWEEP}\n`
      : ''
  } else if (args[0] != 'blame') out = 'base\n'
  return Promise.resolve({ ok: true, code: 0, out, err: '' })
}
// The dot's words are too far for a large commit's, and near enough for a small
// one's.
let NEAR: Record<string, number> = { dot: .6, negative: .8, other: .4 }
let meaning: Meaning = (_, { within } = {}) =>
  Promise.resolve(
    String(within).includes('.entity.eid')
      ? Object.entries(NEAR).map(([entity, similarity]) => ({
        entity,
        similarity,
        excerpt: '',
      }))
      : [],
  )
let quoted = (answer: string) => (answer.match(/^>.*/gm) ?? []).sort()
let OURS = ['> keep it a green dot', '> that status is too negative']

test('a described part finds its code, and what was said behind that', async () => {
  let answer = await about(g, '/repo', { words: "the card's status" }, {
    git,
    meaning,
  })
  equal(quoted(answer), OURS)
})

test('an edit is told a sweeping commit’s words only where they are about its lines', async () => {
  let b = before(g, { git, wait: null, meaning: () => meaning })
  equal(quoted(await b.said('/repo', () => ({ context: 'one' }))), OURS)
})

test('a meaning that fails is reported, and the words are said by commit', async () => {
  let faults: unknown[] = []
  let b = before(g, {
    git,
    wait: null,
    meaning: () => () => Promise.reject(new Error('no embedder')),
    report: (e) => faults.push(e),
  })
  equal(quoted(await b.said('/repo', () => ({ context: 'one' }))).length, 3)
  equal(faults.length, 1)
})
