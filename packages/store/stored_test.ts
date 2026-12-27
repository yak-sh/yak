import { assertEquals } from '@std/assert'
import { type Bundle, type Graph, mint, type Plugin } from '@yaks/graph'
import { test } from '@yaks/testing'
import { storedOf } from './stored.ts'

let made = () => {
  let wrote: Bundle[][] = [], used = 0, app: string | null = null
  let graph = {
    apply: (rows: Bundle[]) => (wrote.push(rows), Promise.resolve(rows)),
  } as unknown as Graph
  let kernel = {} as Graph
  let stored = storedOf<{ KEY: string }>({
    name: () => 'recipes',
    app: () => app,
    mail: () => null,
    meta: () => false,
    context: () => undefined,
    env: () => ({ KEY: 'k' }),
    directory: () => undefined,
    kernel: () => undefined,
    graph: () => graph,
    kernelGraph: () => kernel,
    used: () => used++,
    commands: () => ({}),
    command: () => Promise.resolve([]),
    manifest: () => ({}),
    broke: () => {},
    now: () => 0,
    log: () => ({ name: 'log', hooks: {} }) as Plugin,
  })
  return {
    stored,
    graph,
    kernel,
    wrote,
    uses: () => used,
    be: (a: string) => app = a,
  }
}

test('a write as somebody goes through the callers graph, signed', async () => {
  let { stored, graph, kernel, wrote, uses } = made()
  let at = stored(graph)
  assertEquals(at.graph === kernel, true)
  await at.as(
    'ann',
    [{ entity: { eid: mint() }, doc: { title: 'Soup' } }],
    'turn',
  )
  let { $actor } = wrote[0][0] as { $actor?: Record<string, unknown> }
  assertEquals([$actor?.by, $actor?.via], ['ann', 'turn'])
  assertEquals(uses(), 1)
})

test('a store lends what it is as it is asked', () => {
  let { stored, graph, be } = made()
  assertEquals(stored(graph).app, null)
  be('a1')
  assertEquals(stored(graph).app, 'a1')
  assertEquals('kernel' in stored(graph), false)
})
