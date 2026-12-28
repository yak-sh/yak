import { test } from '@yaks/testing'
import { assertEquals, assertMatch } from '@std/assert'
import { type Comp, graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { contextDoc, snapshot } from './mod.ts'
import { outputView } from './output.ts'

// A tool's answer as data (@yaks/tools `result`), declared here alone.
const vocab = loadVocab([contextDoc, {
  $defs: {
    result: {
      component: true,
      type: 'object',
      properties: { call: { type: 'string' }, value: { type: 'object' } },
    },
  },
}])
const g = graph({ vocab, storage: ram(vocab) })
const source = crypto.randomUUID()
const body = 'a'.repeat(2000)
const revision = (await snapshot(body, source)).revision
const handle = derivedEid('output:' + source + ':' + revision)

const entry = { entity: { eid: source }, content: { body } }
const view = await outputView(g, entry, 512)
const rows = await g.read('.context_output')

test('bounded output retains its immutable snapshot under a UUID handle', () => {
  assertMatch(
    handle,
    /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  )
  assertMatch(view, new RegExp(`entity=${handle}`))
  const [stored] = rows
  assertEquals(stored.entity.eid, handle)
  assertEquals((stored.context_output as Comp).body, body)
})

test('bounded output replay reuses its stored snapshot', async () => {
  assertEquals(await outputView(g, entry, 512), view)
  assertEquals((await g.read('.context_output')).length, 1)
})

test('concise tool prose survives large structured backing data', async () => {
  let text = 'entry-1 · entry — Their dentist is Dr Alvarez.'
  let compact = {
    entity: { eid: crypto.randomUUID() },
    content: { body: text },
    result: { value: { result: [{ content: { body } }] } },
  }
  assertEquals(await outputView(g, compact, 512), text)
})

test('a result read without its value is viewed by the value it keeps', async () => {
  let eid = crypto.randomUUID()
  let value = { rows: [body] }
  await g.apply([{ entity: { eid }, result: { call: 'c', value } }])
  let read = await outputView(
    g,
    { entity: { eid }, result: { call: 'c' } },
    512,
  )
  let whole = await outputView(g, {
    entity: { eid },
    result: { call: 'c', value },
  }, 512)
  assertEquals(read, whole)
  assertEquals(JSON.parse(read).bytes > 512, true)
})

test("a long command's output shows its start, its end and what failed, and is kept whole", async () => {
  let ok = Array(2000).fill('ok 1234567')
  let log = ['began', ...ok, 'Error: no such file', ...ok, '1 failed'].join(
    '\n',
  )
  let sent = await outputView(g, {
    entity: { eid: crypto.randomUUID() },
    content: { body: log },
  })
  assertEquals(sent.length < 5000, true)
  for (let shown of ['\nbegan\n', '\n2002: Error: no such file\n']) {
    assertEquals(sent.includes(shown), true)
  }
  assertEquals(sent.endsWith('\n1 failed'), true)
  let id = sent.match(/entity=([\da-f-]{36})/)![1]
  let [kept] = await g.get([id], ['context_output'])
  assertEquals((kept.context_output as Comp).body, log)
})

test('rows too long to send whole are shown as their words, and kept as rows', async () => {
  let rows = [{ entity: { eid: 'T-1' }, doc: { body } }]
  let text = '---\nid: T-1\n---\n' + 'a line\n'.repeat(4000)
  let sent = await outputView(g, {
    entity: { eid: crypto.randomUUID() },
    content: { body: text },
    result: { value: { result: rows } },
  })
  assertEquals(sent.includes('\n---\nid: T-1\n'), true)
  assertEquals(sent.length < 5000, true)
  let id = sent.match(/kept as ([\da-f-]{36})/)![1]
  let [kept] = await g.get([id], ['context_output'])
  assertEquals(JSON.parse(String((kept.context_output as Comp).body)), {
    result: rows,
  })
})
