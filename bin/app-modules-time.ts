#!/usr/bin/env -S deno run -A
// What an app's page costs to compile file by file, against bundling it, on
// this machine: for each `apps/<name>/<entry>`, the modules a bundle of it
// reaches (the app's own, @yaks packages, npm), its minified bytes and the ms
// native esbuild takes, then the ms sucrase (@yaks/esbuild/strip) takes to strip
// every one of those files on its own, the app's own files alone, and the
// largest of them, then compiles and keeps every file on its own
// (@yaks/esbuild/file) cold, and again after an edit to the largest own file
// with the names before known. Printed as one JSON line per entry.
//
//   deno run -A bin/app-modules-time.ts vale/main.ts packing/main.ts
import { join } from '@std/path'
import { compiled, strip } from '@yaks/esbuild/strip'
import { compiledFiles, keptBatch, sourcesOf } from '@yaks/esbuild/file'

let root = new URL('..', import.meta.url).pathname
let scratch = await Deno.makeTempDir()
let entries = Deno.args.length
  ? Deno.args
  : ['vale/main.ts', 'packing/main.ts', 'church-website/site.ts']

let where = (path: string) =>
  path.startsWith('apps/')
    ? 'app'
    : path.startsWith('packages/')
    ? 'yaks'
    : 'npm'

let ms = (t0: number) => Math.round(performance.now() - t0)

for (let entry of entries) {
  let meta = join(scratch, 'meta.json'), out = join(scratch, 'out.js')
  let t0 = performance.now()
  await new Deno.Command(join(root, 'node_modules/.bin/esbuild'), {
    args: [
      `apps/${entry}`,
      '--bundle',
      '--format=esm',
      '--minify',
      `--metafile=${meta}`,
      `--outfile=${out}`,
      '--log-level=error',
      '--loader:.wasm=file',
      '--loader:.png=file',
    ],
    cwd: root,
  }).output()
  let bundle = ms(t0)
  let inputs = Object.keys(JSON.parse(await Deno.readTextFile(meta)).inputs)
  let count: Record<string, number> = { app: 0, yaks: 0, npm: 0 }
  for (let path of inputs) count[where(path)]++
  let scripts = await Promise.all(
    inputs.filter((p) => /\.(m?[jt]sx?)$/.test(p)).map(async (p) =>
      [p, await Deno.readTextFile(join(root, p))] as const
    ),
  )
  let pass = (files: typeof scripts) => {
    let t = performance.now()
    for (let [p, text] of files) strip(p, text)
    return ms(t)
  }
  pass(scripts) // the first pass warms sucrase
  let own = scripts.filter(([p]) => p.startsWith('apps/'))
  let [p, text] = own.toSorted((a, b) => b[1].length - a[1].length)[0]
  let t = performance.now()
  for (let i = 0; i < 20; i++) strip(p, text)
  let largest = +((performance.now() - t) / 20).toFixed(1)
  // Every file compiled on its own and kept as one batch (@yaks/esbuild/file),
  // into a keep that starts empty; then one edit to the largest own file,
  // with the names the first pass made known, as a release after it would.
  let held = new Map<string, Uint8Array>()
  let store = {
    put: (
      key: string,
      bytes: Uint8Array,
    ) => (held.set(key, bytes), Promise.resolve()),
  }
  // Each file's address is what a host already keeps it under, so it is
  // made before the clock starts.
  let sources = await sourcesOf(
    scripts.map(([path, source]) => ({ path, source })),
  )
  let editedSources = await sourcesOf(
    scripts.map(([path, source]) => ({
      path,
      source: path == p ? source + '\n// edited\n' : source,
    })),
  )
  t = performance.now()
  let { names, fresh } = await compiledFiles(sources, compiled)
  await keptBatch(store, fresh)
  let cold = ms(t)
  t = performance.now()
  let edited = await compiledFiles(editedSources, compiled, {
    known: new Set(names.values()),
  })
  await keptBatch(store, edited.fresh)
  let edit = ms(t)
  console.log(JSON.stringify({
    entry,
    modules: { ...count, all: inputs.length },
    bundle: { ms: bundle, bytes: (await Deno.stat(out)).size },
    strip: {
      all: pass(scripts),
      own: pass(own),
      largest: {
        path: p,
        bytes: text.length,
        ms: largest,
      },
    },
    files: { cold, edit, kept: fresh.size + edited.fresh.size },
  }))
}
await Deno.remove(scratch, { recursive: true })
