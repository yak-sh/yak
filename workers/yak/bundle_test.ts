// The kernel's modules load in the Worker: no chunk imports a node module
// the runtime lacks (bundle.ts `lacking`).
import { cleanup, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { build, stop } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { carried, lacking, options } from './bundle.ts'
import { drawingAt } from './docs.ts'

cleanup(stop)

test('every door the kernel opens imports only node modules the Worker has', async () => {
  let root = dirname(fileURLToPath(import.meta.url))
  let { metafile } = await build({
    ...options(root),
    outdir: join(root, '.modules-test'),
    splitting: false,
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
