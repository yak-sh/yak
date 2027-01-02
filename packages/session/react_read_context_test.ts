// A session's reads go stale as another actor edits what it was shown: one
// line a change, told twice at most; none for a field it was not shown.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, graph, identityEid } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { mem } from '../sqlite/testing.ts'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { modelDoc, type Request } from '@yaks/model'
import { toolsDoc } from '@yaks/tools/vocab'
import { toolEid } from '@yaks/tools'
import { contextDoc } from '@yaks/context'
import { taskDoc } from '@yaks/task/vocab'
import { docDoc } from '@yaks/doc'
import { effectDoc } from '@yaks/effects'
import { sessionDoc } from './comp.ts'
import { sessionDerived } from './status.ts'
import { react } from './react.ts'
import { sessions } from './plugin.ts'
import { digest } from './read-context.ts'

let vocab = loadVocab([
  sessionDoc,
  modelDoc,
  toolsDoc,
  contextDoc,
  effectDoc,
  kernelDoc,
  provenanceDoc,
  archetypeDoc,
  taskDoc,
  docDoc,
  {
    $defs: {
      fake: {
        component: true,
        type: 'object',
        properties: { reply: { type: 'string' } },
      },
    },
  },
], [kernelKeywords])

// A session that has read `task` (its body only) through graph_show, then is
// asked to go on. `edit` writes the graph as another actor would; `say` sends
// the session one input and returns how many requests it made.
let session = async () => {
  let d = mem(), s = storage(d, vocab, { derived: sessionDerived(vocab) })
  let g = graph({ vocab, storage: s, plugins: [sessions()] })
  let m = identityEid('model', ['fake'])
  let n = 0
  let add = (eid: string, comps: Record<string, unknown>): Bundle =>
    ({
      entity: { eid },
      entry: { session: 'parent', seq: ++n },
      ...comps,
    }) as Bundle
  await g.apply([
    { entity: { eid: m }, model: { name: 'fake' } },
    { entity: { eid: 'parent' }, session: {} },
    { entity: { eid: 'task' }, doc: { title: 'Draft', body: 'one' } },
    add('call', {
      call: { to: toolEid('graph_show'), id: 'c1', args: { id: 'task' } },
    }),
    add('result', {
      result: { call: 'call' },
      content: { body: 'Draft: one' },
      shown: {
        rows: [{ eid: 'task', comps: { doc: { body: digest('one') } } }],
      },
    }),
  ])
  let asked: Request[] = []
  let model = (request: Request) => {
    asked.push(request)
    return Promise.resolve({
      id: 'r',
      model: 'fake',
      items: [{ kind: 'assistant' as const, text: 'done' }],
    })
  }
  let k = 0
  return {
    edit: (b: Bundle) => g.apply([b]),
    async say(): Promise<number> {
      // No seq: the runner numbers the entries it writes itself.
      k++
      await g.apply([
        {
          entity: { eid: 'say' + k },
          entry: { session: 'parent' },
          using: { model: m },
          sending: { window: 16 },
          content: { body: 'next' },
        } as Bundle,
      ])
      let before = asked.length
      for (let i = 0; i < 3 && asked.length == before; i++) {
        await react(g, 'parent', { tools: [], model })
      }
      return asked.length - before
    },
    // The lines telling of the task's body in the newest request.
    told(): number {
      let last = asked.at(-1)!
      return last.items.filter((i) =>
        JSON.stringify(i).includes('task: doc.body: ')
      ).length
    },
  }
}

test('another actor editing a shown body is told once, once more, then not', async () => {
  let t = await session()
  await t.say()
  let counts: number[] = []
  for (let body of ['two', 'three', 'four']) {
    await t.edit({ entity: { eid: 'task' }, doc: { body } })
    await t.say()
    counts.push(t.told())
  }
  assertEquals(counts, [1, 2, 2])
})

test('an edit to a property the session was not shown is not told', async () => {
  let t = await session()
  await t.say()
  await t.edit({ entity: { eid: 'task' }, doc: { title: 'Renamed' } })
  await t.say()
  assertEquals(t.told(), 0)
})
