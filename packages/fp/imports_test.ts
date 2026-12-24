import { equal, test } from '@yaks/testing'
import { importing, lend, together } from './imports.ts'

let at = (text: string) =>
  `data:application/javascript,${encodeURIComponent(text)}`
let a = at('export let name = "a from source"')
let b = at('export let name = "b from source"')
let names = (modules: unknown[]) =>
  modules.map((m) => (m as { name: string }).name)

test('a lent module answers for its address, and the rest are loaded', async () => {
  lend({ [a]: () => ({ name: 'a held' }) })
  try {
    equal((await importing(a)).name, 'a held')
    equal(names(await together([b, a])), ['b from source', 'a held'])
  } finally {
    lend({})
  }
  equal(names(await together([a, b])), ['a from source', 'b from source'])
})
