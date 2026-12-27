// Any session's page through its route, over a stored graph: no persona, no
// space and no @yaks/operator in it.
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { type Bundle, graph } from '@yaks/graph'
import { mem } from '../sqlite/testing.ts'
import { storage } from '@yaks/sqlite'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { contextDoc } from '@yaks/context/vocab'
import { loadVocab } from '@yaks/vocab'
import { identityEid } from '@yaks/graph/identity'
import { toolEid } from '@yaks/tools/result'
import { sessionDoc } from './comp.ts'
import { PAGE_PATH } from './page-path.ts'
import { routes } from './routes.ts'
import { sessionDerived } from './status.ts'
import { PAGE } from './talk.ts'

let vocab = loadVocab([
  kernelDoc,
  docDoc,
  edgeDoc,
  taskDoc,
  provenanceDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  contextDoc,
], [kernelKeywords, edgeKeywords])
let g = graph({
  storage: storage(mem(), vocab, { derived: sessionDerived(vocab) }),
  vocab,
})
let MODEL = identityEid('model', ['m'])
let LOOK = toolEid('look')
let created = { at: new Date(Date.now() - 60_000).toISOString() }
let says = (session: string, seq: number, comps: object): Bundle => ({
  entity: { eid: `${session}-${seq}` },
  entry: { session, seq },
  created,
  ...comps,
})
let input = (body: string) => ({ content: { body } })
let reply = (body: string) => ({ output: {}, content: { body } })
await g.apply([
  { entity: { eid: MODEL }, model: { name: 'm', label: 'Model One' } },
  { entity: { eid: LOOK }, tool: { name: 'look', title: 'Look around' } },
  {
    entity: { eid: 'top' },
    session: { id: 'top-run' },
    doc: { title: 'Plan <the> trip' },
    created,
  },
  says('top', 1, input('Plan a trip')),
  says('top', 2, { ask: { to: MODEL, through: 'top-1' } }),
  says('top', 3, {
    call: { to: LOOK, args: { path: 'map' }, source: 'top-2' },
  }),
  {
    entity: { eid: 'kid' },
    session: {},
    spawned: { parent: 'top', call: 'top-3' },
    doc: { title: 'Find a hotel' },
    created,
  },
  says('kid', 1, { ...input('You are a helper'), prompt: {} }),
  says('kid', 2, input('Find one by the sea')),
  says('kid', 3, { ask: { to: MODEL, through: 'kid-2' } }),
  says('kid', 4, {
    output: { source: 'kid-3' },
    content: { body: 'Found **three**.' },
  }),
  { entity: { eid: 'over' }, session: { ended: true }, created },
  says('over', 1, input('Never answered')),
  { entity: { eid: 'long' }, session: {}, created },
  ...Array.from(
    { length: PAGE + 5 },
    (_, i) =>
      says('long', i + 1, i % 2 ? reply(`r${i + 1}`) : input(`w${i + 1}`)),
  ),
], { trusted: true, stamp: false })

let doors = routes({ graph: g })
let open = async (path: string) => {
  let door = doors.find((r) => r.path == `${PAGE_PATH}/*`)!
  let res = await door.handle(new Request(`http://box${PAGE_PATH}/${path}`))
  return { status: res.status, doc: parseHTML(await res.text()).document }
}
let text = (at: { textContent: string | null } | null) =>
  at?.textContent?.replace(/\s+/g, ' ').trim()

test('a session’s page shows its words, how it stands and its helpers', async () => {
  let { status, doc } = await open('top')
  equal(status, 200)
  equal(text(doc.querySelector('h1')), 'Plan <the> trip')
  equal(text(doc.querySelector('.Head_Facts span')), 'Running')
  equal(text(doc.querySelector('.Transcript_Bubble')), 'Plan a trip')
  let row = doc.querySelector('[data-help="kid"]')!
  equal(row.querySelector('a')?.getAttribute('href'), `${PAGE_PATH}/kid`)
  equal(text(row.querySelector('[data-recap]')), 'Found three.')
  equal(text(row.querySelector('[data-runs]')), 'Model One')
})

test('a helper’s page leads back to the session that started it, its folds readable with no script', async () => {
  let { doc } = await open('kid')
  let back = doc.querySelector('.Head_Eyebrow a')!
  equal(back.getAttribute('href'), `${PAGE_PATH}/top`)
  equal(text(back), 'Back to Plan <the> trip')
  equal(text(doc.querySelector('.Head_Facts span')), 'Done')
  equal(doc.querySelector('aside'), null)
  equal(doc.querySelector('[data-unfetched]'), null)
  equal(doc.body.textContent!.includes('You are a helper'), true)
})

test('a session stopped from outside is not at work', async () => {
  let { doc } = await open('over')
  equal(text(doc.querySelector('.Head_Facts span')), 'Stopped')
})

test('a long session’s earlier entries are a page away, every one drawn', async () => {
  let ids = (doc: Document) =>
    [...doc.querySelectorAll('[id^="row-"]')].map((r) => r.id)
  let newest = (await open('long')).doc
  equal(ids(newest).length, PAGE)
  equal(ids(newest).at(-1), `row-long-${PAGE + 5}`)
  let link = [...newest.querySelectorAll('a')].find((a) =>
    text(a) == 'Earlier messages'
  )!
  equal(link.getAttribute('href'), `${PAGE_PATH}/long?before=6`)
  let before = (await open('long?before=6')).doc
  equal(ids(before), [1, 2, 3, 4, 5].map((n) => `row-long-${n}`))
})

test('an address that names no session answers 404', async () => {
  equal((await open('nobody')).status, 404)
  equal((await open(MODEL)).status, 404)
  equal((await open('%')).status, 404)
})

test('a page is read as its reader', async () => {
  let asked: unknown[] = []
  let read = g.read
  let [door] = routes({
    graph: {
      ...g,
      read: ((q, o) => (asked.push(o?.person), read(q, o))) as typeof g.read,
    },
    who: () => Promise.resolve({ by: 'ada' }),
  }).filter((r) => r.path == `${PAGE_PATH}/*`)
  await door.handle(new Request(`http://box${PAGE_PATH}/top`))
  equal([...new Set(asked)], ['ada'])
})
