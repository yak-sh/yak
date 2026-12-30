import { assertEquals } from '@std/assert'
import { cleanup, test } from '@yaks/testing'
import { build, stop } from 'esbuild'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { groups, regroup, shifted } from './regroup.ts'

cleanup(stop)

// `shared` and `base` say what order they load in, `one` and `two` both open
// through a door, and each exports a name the other does too.
let SOURCES = {
  'main.ts': `import { log } from './base.ts'
log.push('main')
export let open = async () => {
  let one = await import('./one.ts')
  let two = await import('./two.ts')
  return [one.name(), two.name(), (await one.inner()).name(), log.join()]
}`,
  'base.ts': `export let log: string[] = [(globalThis as any).began]`,
  'shared.ts': `import { log } from './base.ts'
log.push('shared')
export let shared = (n: string) => 'shared ' + n`,
  'one.ts': `import { shared } from './shared.ts'
export let name = () => shared('one')
export let inner = () => import('./inner.ts')`,
  'two.ts': `import { shared } from './shared.ts'
export let name = () => shared('two')`,
  'inner.ts': `import { shared } from './shared.ts'
import { log } from './base.ts'
export let name = () => shared('inner' + log.length)`,
}

test('a regrouped build runs as it did, each door opened through `opens`', async () => {
  let root = await mkdtemp(join(tmpdir(), 'regroup-'))
  try {
    for (let [name, code] of Object.entries(SOURCES)) {
      await writeFile(join(root, name), code)
    }
    await build({
      absWorkingDir: root,
      entryPoints: ['main.ts'],
      bundle: true,
      splitting: true,
      format: 'esm',
      minify: true,
      sourcemap: true,
      outdir: join(root, 'split'),
    })
    let output = join(root, 'out')
    let modules = await regroup(join(root, 'split'), 'main.js', output, {
      begins: 'globalThis.began = "began"; globalThis.opened = 0',
      opens: 'globalThis.opened++',
    })
    let main = await import(pathToFileURL(join(output, 'main.js')).href)
    assertEquals(await main.open(), [
      'shared one',
      'shared two',
      'shared inner3',
      'began,main,shared',
    ])
    assertEquals((globalThis as unknown as { opened: number }).opened, 3)
    // The entry's closure is one module beside the entry.
    let entry = modules.find((m) => m.entry)!
    assertEquals([entry.file, entry.imports.length], ['main.js', 1])
    // Every import answered is a file written.
    for (let { imports, dynamicImports } of modules) {
      for (let to of [...imports, ...dynamicImports]) {
        await readFile(join(output, to))
      }
    }
  } finally {
    await rm(root, { recursive: true })
  }
})

test('chunks only ever loaded together are one group', () => {
  let none = { now: [], later: [] }
  let links = {
    main: { now: ['a', 'b'], later: ['x', 'y'] },
    a: none,
    b: none,
    x: { now: ['p', 'q', 'a'], later: [] },
    y: { now: ['q'], later: [] },
    p: none,
    q: none,
  }
  assertEquals(groups(links, 'main'), [['a', 'b', 'main'], ['p', 'x'], ['q'], [
    'y',
  ]])
})

test('a shifted map moves only the columns after an edit, on its line', () => {
  let code = 'aa;bb;cc\ndd;ee'
  // Columns 0, 3 and 6, then 0 and 3: `bb` becomes one character.
  assertEquals(
    shifted('AAAA,GAAG,GAAG;AACA,GAAG', code, [{ at: 3, end: 5, text: 'b' }]),
    'AAAA,GAAG,EAAG;AACA,GAAG',
  )
})
