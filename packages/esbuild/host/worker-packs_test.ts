// A module worker's pack runs as its linked modules do (./worker-packs.ts).
import { equal, ok, test } from '@yaks/testing'
import { appModules, keptIn, MODULES } from '../file.ts'
import { linkWorkers } from '../link.ts'
import { packModules, Unpackable } from '../pack.ts'
import { Unpacked } from './packs.ts'
import { workerPacks } from './worker-packs.ts'

let dep = 'https://y.test/__m/dep.js', leaf = 'https://y.test/__m/leaf.js'

// Each worker of `scripts` packed, the store they are kept in, and how many
// packs it took to ask for them twice.
let packed = async (scripts: Record<string, string>) => {
  let kept = new Map<string, Uint8Array>()
  let store = {
    read: (key: string) => Promise.resolve(kept.get(key) ?? null),
    has: (key: string) => Promise.resolve(kept.has(key)),
    put: (key: string, bytes: Uint8Array) =>
      Promise.resolve(void kept.set(key, bytes)),
  }
  let packages: Record<string, string> = {
    [dep]: "import { one } from 'leaf'\nexport let two = one + 1\n" +
      'export let home = import.meta.url',
    [leaf]: 'export let one = 1',
  }
  for (let [at, code] of Object.entries(packages)) {
    kept.set(MODULES + at.split('/').pop(), new TextEncoder().encode(code))
  }
  let imports = { dep, leaf }
  let linking = await linkWorkers({
    modules: Object.fromEntries(Object.keys(scripts).map((p) => [p, p])),
    imports,
  }, {
    source: (path) => Promise.resolve(scripts[path]),
    read: (node) => Promise.resolve(packages[node] ?? scripts[node.slice(2)]),
    keep: (node) =>
      keptIn(store, node.startsWith('./') ? 'app-modules/' : MODULES),
  })
  let count = 0
  let own = appModules(store)
  let ask = () =>
    workerPacks(
      {
        store,
        bundle: (job) => (count++,
          packModules(job).catch((e) => {
            throw e instanceof Unpackable ? new Unpacked(e.message) : e
          })),
      },
      linking,
      imports,
      async (node, name) =>
        node.startsWith('./') ? (await own({ name }))! : new TextDecoder()
          .decode(kept.get(MODULES + node.split('/').pop())),
    )
  let packs = await ask()
  equal(await ask(), packs)
  return { packs, linking, count, text: (name: string) => own({ name }) }
}

test('a worker packs with its packages, and loads the rest beside itself, at its own address', async () => {
  let { packs, linking, count, text } = await packed({
    'main.js': "new Worker(new URL('./w/grow.js', import.meta.url))",
    'w/grow.js': "import { two, home } from 'dep'\n" +
      "import { png } from '../lib/n.js'\n" +
      'export let at = import.meta.url\n' +
      "export let said = [two, home, png, import('./later.js')]",
    'w/later.js': "import { two } from 'dep'\nexport let late = two * 2",
    'lib/n.js': "export let png = new URL('./a.png', import.meta.url).href",
  })
  equal(count, 1)
  let dir = await Deno.makeTempDir()
  try {
    // As a host serves it: any address by the module its query names.
    let write = async (path: string, name: string) => {
      let code = (await text(name))!
      await Deno.mkdir(`${dir}/w`, { recursive: true })
      await Deno.writeTextFile(`${dir}/w/${path}`, code)
      for (
        let [, to, v] of code.matchAll(/"\.\/([^"?]+)\?v=([a-f0-9]{64})"/g)
      ) {
        if (to != path) await write(to, v)
      }
    }
    await write('grow.js', packs.get(linking.workers['w/grow.js'])!)
    let grow = await import(`file://${dir}/w/grow.js`)
    let [two, home, png, later] = grow.said
    // A package module's address is its linked one, as when it loads alone.
    let at = dep.replace('dep', linking.linked[dep])
    equal([two, home, png], [2, at, `file://${dir}/lib/a.png`])
    equal(grow.at, `file://${dir}/w/grow.js`)
    equal((await later).late, 4)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a worker that will not pack is left linked, and one it is started by still packs', async () => {
  let { packs, linking, text } = await packed({
    'main.js': "new Worker(new URL('./a.js', import.meta.url));" +
      "new Worker(new URL('./odd.js', import.meta.url))",
    'a.js': "new Worker(new URL('./b.js', import.meta.url));" +
      "new Worker(new URL('./odd.js', import.meta.url))",
    'b.js': 'postMessage(1)',
    'odd.js': 'import(globalThis.name)',
  })
  let { workers } = linking
  equal(packs.has(workers['odd.js']), false)
  let a = (await text(packs.get(workers['a.js'])!))!
  ok(a.includes(`./b.js?v=${packs.get(workers['b.js'])}`), a)
  ok(a.includes(`./odd.js?v=${workers['odd.js']}`), a)
})
