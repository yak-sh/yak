import { equal, test } from '@yaks/testing'
import { type Child, evaluator, main } from './deno.ts'
import type { Evaluate } from './mod.ts'
import { source } from './source.ts'

type Bridge = Parameters<Evaluate>[1]

// The child's program, run here over pipes in memory.
let child = (): Child => {
  let input = new TransformStream<Uint8Array, Uint8Array>()
  let output = new TransformStream<Uint8Array, Uint8Array>()
  void main(input.readable, output.writable).catch(() => {})
  return {
    started: Promise.resolve(),
    stdin: input.writable,
    stdout: output.readable,
    kill: () => {},
  }
}
let bridge: Bridge = {
  call: (set, name, args) =>
    name == 'broken'
      ? Promise.reject(new Error('no such row'))
      : Promise.resolve({
        content: [{ type: 'text', text: `${set}.${name} ${args}` }],
      }),
  read: (id) => Promise.resolve({ kept: id }),
  prepare: (work) => work(),
  file: (app, args) =>
    Promise.resolve({ content: [], structuredContent: { app, args } }),
  mount: (app, paths) => Promise.resolve(paths.map((path) => ({ app, path }))),
}
let entries = ['echo', 'broken'].map((name) => ({
  name,
  path: ['yaks', name],
})) as unknown as Parameters<typeof source>[1]
let ran = async (script: string, start = child) =>
  JSON.parse(
    await evaluator(start)(
      await source(script, entries, 1 << 20, (_, s) => s, { files: true }),
      bridge,
      new AbortController().signal,
    ),
  )

let both = await ran(
  `let said = await Promise.all([1, 2].map((n) => tools.yaks.echo({n})))
   return said.map((s) => s.content[0].text)`,
)
let kept = await ran("return (await results.read('r1')).kept")
let filed = await ran(
  `await fs.writeFile('/tmp/a/b.txt', 'hi')
   await fs.writeFile('/apps/shop/index.html', 'x')
   return [await fs.readdir('/tmp'), await fs.readFile('/tmp/a/b.txt', 'utf8')]`,
)
let refused = await ran('await tools.yaks.broken({})')
let ended = await ran('return 1', () => ({
  ...child(),
  stdout: new ReadableStream({ start: (c) => c.close() }),
})).catch((e) => e.code)

test('a script in a child reaches the tools side by side', () => {
  equal(both, { value: ['yaks.echo {"n":1}', 'yaks.echo {"n":2}'] })
})

test('a script in a child reads a kept result', () => {
  equal(kept, { value: 'r1' })
})

test('a script in a child hears what a call was refused for', () => {
  equal(refused, { error: 'no such row' })
})

test('a child that ends without an answer fails the script', () => {
  equal(ended, 'script')
})

test('a script in a child keeps /tmp files and writes app files', () => {
  equal(filed, { value: [['a'], 'hi'] })
})

test('a module in a child imports the others it was sent with', async () => {
  let said = await evaluator(child)(
    {
      'script.js': `import { WorkerEntrypoint } from 'cloudflare:workers';
export default class extends WorkerEntrypoint {
  async run() {
    let { name } = await import("./tests.js");
    let { app } = await import("./worker.js");
    return name + ' ' + app;
  }
}`,
      'tests.js': "export let name = './app.js'",
      'worker.js': "export { app } from './app.js'",
      'app.js':
        "import { name } from './tests.js'\nexport let app = name.length",
    },
    bridge,
    new AbortController().signal,
  )
  equal(said, './app.js 8')
})
