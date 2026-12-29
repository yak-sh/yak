/** A session drawn as a reply's part, live from the page's graph. */
import { assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { client } from '@yaks/client'
import { contextDoc } from '@yaks/context/vocab'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge/vocab'
import { docs as idDocs } from '@yaks/id/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { modelDoc } from '@yaks/model/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { type HostRegistry, Registry } from '@yaks/react'
import { render } from '@yaks/react/draw'
import { views as generic } from '@yaks/render/views'
import { taskDoc } from '@yaks/task/vocab'
import { lend, test, until } from '@yaks/testing'
import { toolEid } from '@yaks/tools/result'
import { toolsDoc } from '@yaks/tools/vocab'
import { type Host, Part, Ux } from '@yaks/ux'
import { docs as uxDocs } from '@yaks/ux/vocab'
import { loadVocab } from '@yaks/vocab'
import { frames } from '../preact/draw.ts'
import { heldDrafts } from '../ux/host.ts'
import { sessionDoc } from './comp.ts'
import { componentViews } from './views.ts'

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
  ...uxDocs,
  ...idDocs,
  // a page's own word with a property named as a component it lacks
  {
    $defs: {
      reading: { component: true, properties: { lines: { type: 'number' } } },
    },
  },
], [kernelKeywords, edgeKeywords])

let SESSION = '6f1d2c3a-0000-4000-8000-000000000001'
let TASK = '6f1d2c3a-0000-4000-8000-000000000002'
let LOOK = toolEid('look')
let line = (n: number, comps: object) => ({
  entity: { eid: `6f1d2c3a-0000-4000-8000-0000000001${n}0` },
  entry: { session: SESSION, seq: n },
  ...comps,
})

test('a session part says its work and what it is doing, live', async () => {
  let { document } = parseHTML('<main></main>')
  using lent = new DisposableStack()
  lent.defer(lend('document', document))
  lent.defer(frames((f) => setTimeout(f)))
  let front = client(vocab, [], { vault: false, wireVault: false })
  lent.defer(() => front.close())
  front.mutate([
    { entity: { eid: LOOK }, tool: { name: 'look', title: 'Look around' } },
    {
      entity: { eid: TASK },
      task: {},
      doc: { title: 'Find a hotel' },
      claim: { session: SESSION },
    },
    {
      entity: { eid: SESSION, num: 3, prefix: 'S' },
      session: {},
    },
    line(1, { content: { body: 'Find one by the sea' }, using: {} }),
    line(2, { ask: {}, using: {} }),
    line(3, { call: { to: LOOK } }),
  ])
  let host: Host = {
    vocab,
    front,
    drafts: heldDrafts(),
    write: () => {},
    name: (eid) => eid,
    id: (b) => `S-${b.entity.num}`,
    kind: () => 'session',
    link: (eid) => `/e/${eid}`,
    when: (at) => at,
    find: () => Promise.resolve([]),
  }
  let parts = await componentViews()
  let registry: HostRegistry = {
    renderers: [...generic.renderers, ...parts.renderers],
  }
  let root = document.querySelector('main')!
  lent.defer(() => render(null, root))
  render(
    h(
      Registry.Provider,
      { value: registry },
      h(Ux, { host }, h(Part, { part: { id: 'S-3' }, entry: TASK })),
    ),
    root,
  )
  let shown = (selector: string) => root.querySelector(selector)?.textContent
  await until(() => shown('.Rows_Meta')?.includes('Looking around'))
  assertEquals(shown('.Rows_Name')?.trim(), 'Find a hotel')
  assertEquals(root.querySelector('a')?.getAttribute('href'), `/e/${SESSION}`)

  // ended, its claim is let go and the edge to the task it worked names it
  front.mutate([
    { entity: { eid: TASK }, claim: null },
    {
      entity: { eid: '6f1d2c3a-0000-4000-8000-000000000004' },
      edge: { from: SESSION, to: TASK },
      worked: {},
    },
    line(4, { result: { call: line(3, {}).entity.eid } }),
    line(5, { output: {}, content: { body: '**Booked the Gull.**' } }),
  ])
  await until(() => shown('[data-recap]') == 'Booked the Gull.')
  assertEquals(shown('.Rows_Name')?.trim(), 'Find a hotel')
  assertEquals(
    root.querySelector('[role=img]')?.getAttribute('aria-label'),
    'Done',
  )
})
