/** A reply's parts, drawn from the page's graph. */
import { assert, assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { client } from '@yaks/client'
import { docs as idDocs } from '@yaks/id/vocab'
import { type HostRegistry, Registry } from '@yaks/react'
import { render } from '@yaks/react/draw'
import type { Part as Spec } from '@yaks/markdown'
import { parse } from '@yaks/query/core'
import { views } from '@yaks/render/views'
import { lend, test, tick, until } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import type { Bundle } from '@yaks/graph'
import { frames } from '../preact/draw.ts'
import { type Host, Part, partEid, useHost, Ux } from './mod.ts'
import { heldDrafts } from './host.ts'
import { docs } from './vocab.ts'

let vocab = loadVocab([...docs, ...idDocs, {
  $defs: {
    entity: { component: true, type: 'object', wire: false },
    task: { component: true, properties: { title: { type: 'string' } } },
    Dial: {
      component: true,
      sync: 'none',
      properties: { value: { type: 'number' } },
    },
  },
}])
let T = '6f1d2c3a-0000-4000-8000-000000000001'
let ENTRY = '6f1d2c3a-0000-4000-8000-000000000002'

// A dial's own renderer: its value, and a press that turns it up.
let registry: HostRegistry = {
  renderers: [
    { view: 'Part', match: parse('.Dial'), Render: (p) => h(Turn, p) },
    ...views.renderers,
  ],
}
let Turn = ({ e: b }: { e: Bundle }) => {
  let { write } = useHost()
  let at = (b.Dial as { value: number }).value
  return h(
    'span',
    null,
    h('button', {
      onClick: () => write({ entity: b.entity, Dial: { value: at + 1 } }),
    }, String(at)),
    h('button', {
      'aria-label': 'Send',
      onClick: () => write({ entity: b.entity, Submitted: {} }),
    }),
  )
}

let page = () => {
  let { document } = parseHTML('<main></main>')
  let backs = [lend('document', document), frames((f) => setTimeout(f))]
  let front = client(vocab, [], { vault: false, wireVault: false })
  front.mutate([{
    entity: { eid: T, num: 9, prefix: 'T' },
    task: { title: 'x' },
  }])
  let sent: unknown[] = []
  let host: Host = {
    vocab,
    front,
    drafts: heldDrafts(),
    write: (b) => void sent.push(b),
    name: (eid) => eid,
    id: (b) => `T-${b.entity.num}`,
    kind: () => 'task',
    link: (eid) => `/e/${eid}`,
    when: (at) => at,
    find: () => Promise.resolve([]),
  }
  let root = document.querySelector('main')!
  return {
    front,
    sent,
    root,
    draw: (part: Spec) =>
      render(
        h(
          Registry.Provider,
          { value: registry },
          h(Ux, { host }, h(Part, { part, entry: ENTRY })),
        ),
        root,
      ),
    [Symbol.dispose]: () => {
      render(null, root)
      front.close()
      for (let back of backs.reverse()) back()
    },
  }
}

test('an entity is drawn by the id a person reads, linked', async () => {
  using p = page()
  p.draw({ id: 'T-9' })
  await until(() => p.root.querySelector('a'))
  assertEquals(p.root.querySelector('a')!.getAttribute('href'), `/e/${T}`)
})

test('an entity that is not there draws nothing, an empty query says so', async () => {
  using p = page()
  p.draw({ id: 'D-9' })
  await tick()
  assertEquals(p.root.textContent, '')
  p.draw({ query: '.task .task.title=none' })
  await until(() => p.root.textContent == 'Nothing here.')
  p.draw({ query: '.task' })
  await until(() => p.root.querySelector('a'))
})

test('a query that names no limit lists 20 and says it stopped', async () => {
  using p = page()
  p.front.mutate(
    Array.from({ length: 24 }, (_, i) => ({
      entity: { eid: `6f1d2c3a-0000-4000-8000-0000000002${10 + i}` },
      task: { title: `t${i}` },
    })),
  )
  p.draw({ query: '.task' })
  await until(() => p.root.textContent?.includes('The list stops at 20.'))
  assertEquals(p.root.querySelectorAll('a').length, 20)
  p.draw({ query: '.task&.limit=3' })
  await until(() => p.root.querySelectorAll('a').length == 3)
  assertEquals(p.root.textContent?.includes('The list stops'), false)
})

test('a part the page cannot read is its words', async () => {
  using p = page()
  for (
    let part of [{ query: '.task.nosuch=1' }, { app: 'a', query: '.task' }]
  ) {
    p.draw(part)
    await until(() => p.root.querySelector('code'))
  }
})

test('an unstored part stays on the page, with what was changed', async () => {
  using p = page()
  let part = { bundle: { Dial: { value: 5 } }, name: 'rate' }
  p.draw(part)
  let eid = partEid(ENTRY, part)
  await until(() => p.front.ent(eid))
  assert(p.front.ent(eid)!.local)
  p.root.querySelector('button')!.click()
  await until(() => p.root.textContent == '6')
  render(null, p.root)
  p.draw(part)
  await until(() => p.root.textContent == '6')
  assertEquals(p.sent, [])
})

test('a stored component is not taken as an unstored part', async () => {
  using p = page()
  p.draw({ bundle: { task: { title: 'y' } } })
  await until(() => p.root.querySelector('code'))
  assertEquals(p.front.read('.task').length, 1)
})

test('a change to an unstored part is named in the page trail, and sending it hands the host what it holds', async () => {
  using p = page()
  let trail: string[] = []
  let key = Symbol.for('yaks.report-crumb')
  Reflect.set(
    globalThis,
    key,
    (c: string, m: string) => trail.push(`${c}: ${m}`),
  )
  try {
    let part = { bundle: { Dial: { value: 5 } }, name: 'rate' }
    p.draw(part)
    let eid = partEid(ENTRY, part)
    await until(() => p.front.ent(eid))
    p.root.querySelector('button')!.click()
    await until(() => p.root.textContent == '6')
    p.root.querySelectorAll('button')[1].click()
    assertEquals(trail, ['change: rate Dial.value', 'submit: rate'])
    let [sent] = p.sent as Bundle[]
    assertEquals(sent.Dial, { value: 6 })
    assertEquals(sent.Submitted, { name: 'rate' })
    assertEquals(sent.local, undefined)
  } finally {
    Reflect.deleteProperty(globalThis, key)
  }
})
