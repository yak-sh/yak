import { equal, test, throws } from '@yaks/testing'
import { toolkits } from '../plan.ts'
import { entriesOf, pickedFrom } from './catalog-stream.ts'

// `text` in chunks of `size` bytes, so a chunk ends anywhere in an entry.
let streamed = (text: string, size: number) => {
  let bytes = new TextEncoder().encode(text), at = 0
  return new ReadableStream<Uint8Array>({
    pull: (c) => {
      if (at >= bytes.length) return c.close()
      c.enqueue(bytes.slice(at, at += size))
    },
  })
}

let kit = (text: string, dependencies = {}, more = {}) => ({
  files: { 'package.json': '{}', 'mod.ts': text },
  dependencies,
  version: `sha256:${text.length}`,
  ...more,
})
let catalog = {
  '@yaks/a': kit('let a = "}, {" // \\ é 🐂', { '@yaks/b': 'platform' }),
  '@yaks/b': kit("let b = ['\\\\', '\"']"),
  '@yaks/c': kit('let c'),
  '@yaks/paint': kit('let paint = 1', {}, {
    renderer: { dependency: 'preact', aliases: {} },
  }),
}

test('a JSON object reads the same whole or streamed, wherever its chunks end', async () => {
  for (
    let text of [JSON.stringify(catalog), JSON.stringify(catalog, null, 2)]
  ) {
    for (let size of [1, 2, 3, 7, 64, 1 << 20]) {
      let got = await Array.fromAsync(entriesOf(streamed(text, size)))
      equal(Object.fromEntries(got), catalog)
    }
  }
  equal(await Array.fromAsync(entriesOf(streamed('{}', 1))), [])
})

test('a JSON object cut short is refused, not read as a smaller one', async () => {
  let text = JSON.stringify(catalog)
  for (let cut of ['', text.slice(0, -1), text.slice(0, 40)]) {
    await throws(() => Array.fromAsync(entriesOf(streamed(cut, 16))))
  }
})

test('a catalog keeps the packages asked for and a renderer, and none of another kernel', async () => {
  let text = JSON.stringify(catalog), own = toolkits(catalog)
  let picked = (names: string[], kit = own) =>
    pickedFrom(streamed(text, 50), new Set(names), kit)
  equal(await picked(['@yaks/b']), {
    '@yaks/b': catalog['@yaks/b'],
    '@yaks/paint': catalog['@yaks/paint'],
  })
  // The package that differs is one nobody asked for.
  let other = { ...own, '@yaks/c': { version: 'sha256:other', uses: [] } }
  equal(await picked(['@yaks/b'], other), null)
})
