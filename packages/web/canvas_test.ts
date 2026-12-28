// What a canvas offers of the pages its plugins contribute.
import { equal, ok, test } from '@yaks/testing'
import { canvas, viewPages } from './canvas.ts'

test('a page that asks its package’s routes is offered only where they are composed', async () => {
  let whole = ['@yaks/browse', '@yaks/connections']
  let narrowed = [
    '@yaks/browse',
    { use: '@yaks/connections', facets: ['vocab' as const, 'tools' as const] },
  ]
  equal(await viewPages(whole), ['/connections'])
  equal(await viewPages(narrowed), [])
  equal(await viewPages([...narrowed, '@yaks/connections']), [
    '/connections',
    '/connections',
  ])
  let [full, bare] = [await canvas(whole), await canvas(narrowed)]
  ok(!full.entry.code.includes('places:'))
  ok(bare.entry.code.includes('places: f'))
  ok(full.recipe != bare.recipe)
})
