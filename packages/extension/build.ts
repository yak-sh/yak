// The unpacked extension, written to a directory Chrome loads: the static
// manifest and pages, the service worker, the side panel's bridge and the
// microphone page bundled by esbuild, and the icons drawn from yaks.app's own
// mark, the picture its favicon and app icons come from.
//
//   deno run -A packages/extension/build.ts <outdir>

import { build as bundle, stop } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { png } from './icon.ts'

let HERE: string = fileURLToPath(new URL('.', import.meta.url))

/** The mark the icons are drawn from: yaks.app's, as the site serves it. */
export let MARK: string = HERE + '../../workers/yak/public/icon-512.png'

/** The icon sizes the manifest names. */
export let SIZES: number[] = [16, 32, 48, 128]

// Copied as they are.
let STATIC = ['manifest.json', 'panel.html', 'panel.css', 'mic.html', 'mic.css']

// Bundled, each from the module of its name.
let SCRIPTS = ['background', 'panel', 'mic']

let script = async (name: string) =>
  (await bundle({
    entryPoints: [`${HERE}${name}.ts`],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome133',
    write: false,
    logLevel: 'silent',
  })).outputFiles[0].contents

/** Write the unpacked extension to `dir`, its icons drawn from `mark`. */
export let build = async (dir: string, mark = MARK): Promise<string[]> => {
  await Deno.mkdir(dir, { recursive: true })
  let files: Record<string, Uint8Array | string> = {}
  for (let name of STATIC) files[name] = await Deno.readTextFile(HERE + name)
  for (let name of SCRIPTS) files[`${name}.js`] = await script(name)
  await stop()
  let drawn = await Deno.readFile(mark)
  for (let n of SIZES) files[`icon${n}.png`] = await png(drawn, n)
  for (let [name, bytes] of Object.entries(files)) {
    typeof bytes == 'string'
      ? await Deno.writeTextFile(`${dir}/${name}`, bytes)
      : await Deno.writeFile(`${dir}/${name}`, bytes)
  }
  return Object.keys(files)
}

if (import.meta.main) {
  let [dir] = Deno.args
  if (!dir) {
    console.error('usage: build.ts <outdir>')
    Deno.exit(2)
  }
  let wrote = await build(dir)
  console.log(`${dir}: ${wrote.join(' ')}`)
}
