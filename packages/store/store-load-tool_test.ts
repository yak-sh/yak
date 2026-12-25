import { match, test, throws } from '@yaks/testing'
import { Pending } from '@yaks/api/log'
import type { Bundle } from '@yaks/graph'
import type { Applying } from './seed.ts'
import { type LoadAt, loading } from './store-load-tool.ts'

let row = (title: string) => JSON.stringify([{ doc: { title } }])
// Two rows too big to go in one write, so a load of them is two parts.
let big = row('x'.repeat(1_000_000))
let files: Record<string, string> = {
  'data/01-places.json': row('Reykjavik'),
  'data/02-notes.json': row('Akureyri'),
  'data/README.md': '# where the cities came from',
  'big/a.json': big,
  'big/b.json': big,
}

let tool = (apply: Applying = () => Promise.resolve(null)) => {
  let at = {
    app: { slug: 'atlas' },
    space: { slug: 'ada' },
    draft: () =>
      Promise.resolve({
        view: {
          get: (key: string) =>
            Promise.resolve(new TextEncoder().encode(files[key.slice(3)])),
        },
        root: 'at',
        files,
      }),
    words: () => Promise.resolve({ own: { dish: {} }, core: {}, help: '' }),
    apply: () => Promise.resolve(apply),
  } as unknown as LoadAt
  let run = loading({ loadAt: () => Promise.resolve(at) })
  return async (args: Record<string, unknown>) => {
    let said = await run(
      { entity: { eid: 'c' }, call: { args } },
      null as never,
    )
    return (said as Bundle[])[0].content as { body: string }
  }
}

test('a load writes the data files under a path, and says from where', async () => {
  match(await tool()({ path: 'data' }), {
    body: 'loaded 2 entities into ada/atlas from data/01-places.json, ' +
      'data/02-notes.json',
  })
})

test('a load too big for one write goes a part at a time', async () => {
  match(await tool()({ path: 'big' }), {
    body: 'loaded 2 entities into ada/atlas from big/a.json, big/b.json, ' +
      'in 2 parts',
  })
})

test('a load refuses a path, a part or a component there is none of', async () => {
  await throws(() => tool()({ path: 'nowhere' }), 'no file nowhere in atlas')
  await throws(() => tool()({ path: 'data', part: 2 }), 'data is 1 part')
  await throws(
    () => tool()({ path: 'data', as: 'soup' }),
    'soup is not a component — this app declares dish',
  )
})

test('a load the store keeps for later is pending, not loaded', async () => {
  let load = tool(() => Promise.reject(new Pending('the write is kept')))
  await throws(() => load({ path: 'data' }), 'the write is kept')
})
