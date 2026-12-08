// The package list is JSR's, read a page at a time.
import { equal, test } from '@yaks/testing'
import { JSR, listed } from './packages.ts'

test('every package JSR lists is read across its pages, by name, archived ones left out', async () => {
  let pages: Record<string, unknown> = {
    1: {
      total: 3,
      items: [
        { name: 'graph', description: 'Entities and apply().' },
        { name: 'old', description: 'Gone.', isArchived: true },
      ],
    },
    2: { total: 3, items: [{ name: 'cli' }] },
  }
  let asked: string[] = []
  let get = (url: string) => {
    asked.push(url)
    let page = new URL(url).searchParams.get('page')!
    return Promise.resolve(Response.json(pages[page]))
  }
  equal(await listed(get), [
    { name: 'cli', description: '' },
    { name: 'graph', description: 'Entities and apply().' },
  ])
  equal(asked, [1, 2].map((p) => `${JSR}?limit=100&page=${p}`))
})
