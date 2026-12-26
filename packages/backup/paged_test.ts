import { equal, test } from '@yaks/testing'
import { pagedEntries } from './paged.ts'

test('a list that changes between pages gives each entry once', async () => {
  let names = ['b', 'c', 'd'], kept = new Map<string, unknown>()
  let source = pagedEntries(
    's',
    '1',
    () =>
      names.map((name) => ({ name, open: () => new Blob([name]).stream() })),
    2,
  )
  let work = {
    get: <T>(at: string) => Promise.resolve(kept.get(at) as T | undefined),
    put: (at: string, value: unknown) =>
      Promise.resolve(void kept.set(at, value)),
  }
  let page = async (cursor?: string) => {
    let { entries, next } = await source.page(cursor, work)
    return [entries.map(({ name }) => name), next]
  }
  equal(await page(), [['b', 'c'], '1'])
  names = ['a', 'c', 'd']
  equal(await page('1'), [['a', 'd'], undefined])
  equal(await page('1'), [['a', 'd'], undefined])
})
