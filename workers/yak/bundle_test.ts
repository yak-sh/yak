// The kernel's modules load in the Worker: no chunk imports a node module
// the runtime lacks (bundle.ts `lacking`).
import { cleanup, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { build, stop } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { carried, lacking, options, regroup } from './bundle.ts'
import { drawingAt } from '../../plugins/yaks-app/docs.ts'

cleanup(stop)

test('every door the kernel opens imports only node modules the Worker has', async () => {
  let root = dirname(fileURLToPath(import.meta.url))
  let { metafile } = await build({
    ...options(root),
    outdir: join(root, '.modules-test'),
    write: false,
    minify: false,
    sourcemap: false,
  })
  // esbuild reads the sources itself, where the runner cannot see, so a
  // pass would be kept while a door's imports change under it (bug
  // 520c372f). Each input is read here, through Deno, so it is one this
  // test depends on (@yaks/testing's observed reads).
  for (let input of Object.keys(metafile!.inputs)) {
    if (!input.includes(':')) Deno.statSync(join(root, input))
  }
  assertEquals(lacking(metafile!), {})
})

// A bundled module's import.meta.url is no address a relative URL resolves
// against, as a blob: URL's is not, so a module that resolves one when it
// loads throws "Invalid URL string." in the Worker. @yaks/ui's root carries
// every theme, skin and kit, and each names its stylesheets lazily.
test("@yaks/ui's root loads in the Worker's bundle", async () => {
  let root = dirname(fileURLToPath(import.meta.url))
  let { outputFiles } = await build({
    ...options(root),
    entryPoints: undefined,
    stdin: {
      contents: "export * from '@yaks/ui'",
      resolveDir: root,
      loader: 'ts',
    },
    splitting: false,
    write: false,
    minify: false,
    sourcemap: false,
  })
  let code = outputFiles![0].text
  let at = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try {
    let ui = await import(at)
    assertEquals(typeof ui.themes.linen.css, 'function')
  } finally {
    URL.revokeObjectURL(at)
  }
})

test('Site carries each drawing the build wrote, by its page', async () => {
  let dir = await Deno.makeTempDir()
  try {
    await Deno.mkdir(join(dir, '_docs/docs'), { recursive: true })
    await Deno.writeTextFile(join(dir, drawingAt('/docs/copy')), '{"a":1}')
    assertEquals(await carried(dir), { '/docs/copy': '{"a":1}' })
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a split bundle draws randomness before each module it opens', async () => {
  let root = await Deno.realPath(await Deno.makeTempDir())
  try {
    await Deno.writeTextFile(
      join(root, 'entry.ts'),
      `export let open = () => import('./late.ts')`,
    )
    await Deno.writeTextFile(
      join(root, 'late.ts'),
      `export let id = crypto.randomUUID()`,
    )
    let made = await build({
      absWorkingDir: root,
      entryPoints: ['entry.ts'],
      bundle: true,
      splitting: true,
      format: 'esm',
      minify: true,
      sourcemap: true,
      metafile: true,
      write: false,
      outdir: join(root, 'out'),
    })
    let files = new Map(made.outputFiles.map((f) => [f.path, f.text]))
    let modules = await regroup(
      root,
      made.metafile,
      'entry.ts',
      join(root, 'grouped'),
      (file) => files.get(file)!,
    )
    let entry = modules.find((m) => m.entry)!
    assertEquals(entry.dynamicImports.length, 1)
    let code = await Promise.all(
      [entry.file, ...entry.imports].map((file) =>
        Deno.readTextFile(join(root, 'grouped', file))
      ),
    )
    let all = code.join('\n')
    assertEquals(all.includes('globalThis.yakLend='), true)
    assertEquals(/yakLend\?\.\(\),import\(/.test(all), true)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})
