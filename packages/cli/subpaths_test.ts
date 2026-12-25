/** Selected facets share a dependency graph, without importing optional roles
 * or turning a broken exported facet into an absent one. */
import { watchImports } from '@yaks/fp/imports'
import { equal, ok, test, throws } from '@yaks/testing'
import { subpath, subpaths } from './config.ts'

let at = (dir: string) => new URL(`./fixtures/${dir}`, import.meta.url).href

test('selected facet modules keep request order, shared exports, and module identity', async () => {
  let plugin = at('facets')
  let [graph, vocab, duplicate, root] = await subpaths([
    [plugin, 'graph.ts'],
    [plugin, 'vocab.ts'],
    [plugin, 'graph.ts'],
  ], [`${plugin}/shared.ts`]) as { value: object }[]
  equal(graph.value, vocab.value)
  ok(root.value === graph.value)
  ok(root === await import(`${plugin}/shared.ts`))
  ok(graph === duplicate)
  ok(graph === await subpath(plugin, 'graph.ts'))
  equal(await subpaths([]), [])
  equal(await subpaths([], [`${plugin}/shared.ts`]), [root])
  equal(await subpaths([['@yaks/doc', 'routes']]), [null])
})

test('a broken selected module fails the load without poisoning another selected module', async () => {
  let plugin = at('broken')
  await throws(() => subpaths([[plugin, 'vocab.ts'], [plugin, 'graph.ts']]))
  let good = await subpath<{ docs: unknown[] }>(plugin, 'vocab.ts')
  equal(good?.docs, [])
  await throws(() => subpath(plugin, 'graph.ts'))
  await throws(() => subpaths([[plugin, 'views.ts']]))
  await throws(() => subpath(plugin, 'views.ts'))
  await throws(() => subpath(plugin, 'views'))
})

test('an absent file facet does not break another selected module', async () => {
  let plugin = at('facets')
  let [good, absent] = await subpaths([[plugin, 'vocab.ts'], [
    plugin,
    'missing.ts',
  ]]) as [{ docs: unknown[] }, null]
  equal(good.docs, [])
  equal(absent, null)
  equal(await subpath(plugin, 'views'), null)
  await throws(() =>
    subpaths([[plugin, 'missing.ts']], [`${plugin}/missing.ts`])
  )
})

test('a module one caller loaded is still said to each later one', async () => {
  let plugin = at('facets')
  await subpath(plugin, 'vocab.ts')
  let said: string[] = []
  let off = watchImports((specifier) => said.push(specifier))
  let spec = import.meta.resolve(`${plugin}/vocab.ts`)
  await subpath(plugin, 'vocab.ts')
  ok(said.includes(spec))
  said.length = 0
  await subpaths([[plugin, 'vocab.ts']])
  off()
  ok(said.includes(spec))
})
