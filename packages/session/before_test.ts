// A session changing lines a person's words were behind is told those words
// once, newest first, and is never held by a slow history.
import { type Bundle, graph } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { edgeDoc } from '@yaks/edge'
import { gitDoc } from '@yaks/git'
import type { Run } from '@yaks/git/land'
import { kernelDoc } from '@yaks/kernel/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { equal, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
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
let OLD = 'a'.repeat(40), NEW = 'b'.repeat(40)
let ADA = { by: 'ada' }, BOT = { by: 'bot' }

let entry = (eid: string, seq: number, body: string, by = ADA): Bundle => ({
  entity: { eid },
  entry: { session: 's', seq },
  content: { body },
  $actor: by,
})
let cites = (from: string, to: string): Bundle => ({
  entity: { eid: `${from}-${to}` },
  edge: { from, to },
  cites: {},
})

let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  { entity: { eid: 'ada' }, person: {}, doc: { title: 'Ada' } },
  { entity: { eid: 'bot' }, doc: { title: 'a script' } },
  { entity: { eid: 's' }, session: { id: 's' } },
  { entity: { eid: 't1' }, task: {}, doc: { title: 'one' } },
  { entity: { eid: 't2' }, task: {}, doc: { title: 'two' } },
  { entity: { eid: OLD }, commit: { target: 't1', message: 'one' } },
  { entity: { eid: NEW }, commit: { target: 't2', message: 'two' } },
], { trusted: true })
await g.apply([entry('first', 1, 'call it Saved')], {
  trusted: true,
  now: '2026-01-01T00:00:00.000Z',
})
await g.apply([
  entry('second', 2, 'the dot is green'),
  entry('report', 3, 'the dot is now green', BOT),
], { trusted: true, now: '2026-01-02T00:00:00.000Z' })
await g.apply([
  cites('t1', 'first'),
  cites('t2', 'second'),
  cites('t2', 'report'),
], { trusted: true })

// A checkout at /repo that replaced line 3 of x.ts, which both commits wrote.
let git = (history: () => Promise<void> = async () => {}) => {
  let walks = 0
  let run: Run = async (args) => {
    let out = ''
    if (args.includes('--git-common-dir')) out = '/repo\n/repo/.git\n'
    else if (args.includes('--show-toplevel')) out = '/repo\n'
    else if (args.includes('diff')) {
      out = '--- a/x.ts\n+++ b/x.ts\n@@ -3 +3 @@\n-a\n+b\n'
    } else if (args[0] == 'log') {
      walks++
      await history()
      out = `${NEW}\n\n${OLD}\n`
    } else if (args[0] != 'blame') out = 'base\n'
    return { ok: true, code: 0, out, err: '' }
  }
  return { run, walks: () => walks }
}
let to = (context: string) => () => ({ context })

test("a person's words behind replaced lines are said once per context, newest first", async () => {
  let { run, walks } = git()
  let b = before(g, { git: run, wait: null })
  let said = await b.said('/repo/packages', to('one'))
  equal(said.match(/^>.*/gm), ['> the dot is green', '> call it Saved'])
  equal(await b.said('/repo', to('one')), '')
  equal(await b.said('/repo', to('two')), said)
  b.forget('one')
  equal(await b.said('/repo', to('one')), said)
  equal(walks(), 1)
})

test('words a context holds are left out, and words past its room wait', async () => {
  let b = before(g, { git: git().run, wait: null })
  let held = await b.said('/repo', () => ({
    context: 'holds',
    holds: (w) => w.entity.eid == 'second',
  }))
  equal(held.match(/^>.*/gm), ['> call it Saved'])
  let small = () => ({ context: 'small', room: 450 })
  equal((await b.said('/repo', small)).match(/^>.*/gm), ['> the dot is green'])
  equal((await b.said('/repo', small)).match(/^>.*/gm), ['> call it Saved'])
})

test('a slow history holds no call, and is said with a later one', async () => {
  let done = Promise.withResolvers<void>()
  let b = before(g, { git: git(() => done.promise).run, wait: 0 })
  equal(await b.said('/repo', to('slow')), '')
  done.resolve()
  await b.settle()
  equal(
    (await b.said('/repo', to('slow'))).match(/^>.*/gm),
    ['> the dot is green', '> call it Saved'],
  )
})
