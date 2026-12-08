// The unpacked extension for a configuration, written to a directory the
// browser loads: the manifest, the background and side panel bundled by
// esbuild with the configuration in them, the panel's page, its stylesheet
// (@yaks/ui's parts it wears, in the linen theme and pencil skin the host's
// own pages wear, then its own rules) with the files that points at, and the
// icons drawn from the host's mark.
//
//   deno run -A packages/extension/build.ts <config.json> <outdir>

import { build as bundle, stop } from 'esbuild'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Config, configOf } from './connect.ts'
import { manifest, SIZES } from './manifest.ts'
import { png } from './icon.ts'
import { type Composition, kit, linen, pencil, stylesheet } from '@yaks/ui'

let HERE = fileURLToPath(new URL('.', import.meta.url))

// Each bundle: the module it starts, and the function it calls there.
let ENTRIES = { background: 'start', panel: 'panel' }

// The kit's parts the panel wears (./screen.ts), and what they stand on.
let WORN = [
  'base',
  'Surface',
  'Button',
  'Field',
  'Dot',
  'State',
  'Notice',
  'Card',
  'More',
  'Rows',
]
let worn: Composition = {
  kits: { base: Object.fromEntries(WORN.map((name) => [name, kit[name]])) },
  theme: linen,
  skin: pencil,
}

// A file the kit's sheet points at by its whole address, copied under `ui/`.
let FILED = /url\("(file:\/\/[^"#]+)(#[^"]*)?"\)/g

/** The panel's stylesheet, and the files it points at by where they go. */
let styles = async (): Promise<Record<string, Uint8Array | string>> => {
  let files: Record<string, Uint8Array | string> = {}
  let css = (await stylesheet(worn)).replace(
    FILED,
    (_, file, fragment = '') => {
      let at = `ui/${file.split('/').pop()}`
      files[at] = file
      return `url("${at}${fragment}")`
    },
  )
  for (let [at, file] of Object.entries(files)) {
    files[at] = await Deno.readFile(new URL(file as string))
  }
  files['panel.css'] = css + '\n' + await Deno.readTextFile(HERE + 'panel.css')
  return files
}

let script = async (config: Config, name: string, starts: string) => {
  let { icon: _, ...held } = config
  let out = await bundle({
    stdin: {
      contents: `import { ${starts} } from './${name}.ts'\n` +
        `${starts}(${JSON.stringify(held)})\n`,
      resolveDir: HERE,
      sourcefile: `${name}.entry.ts`,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome120',
    write: false,
    logLevel: 'silent',
  })
  return out.outputFiles[0].contents
}

/** Write the unpacked extension for a configuration to `dir`. */
export let build = async (config: Config, dir: string): Promise<string[]> => {
  await Deno.mkdir(dir, { recursive: true })
  await Deno.mkdir(`${dir}/ui`, { recursive: true })
  let files: Record<string, Uint8Array | string> = {
    'manifest.json': JSON.stringify(manifest(config), null, 2) + '\n',
    'panel.html': await Deno.readTextFile(HERE + 'panel.html'),
    ...await styles(),
  }
  for (let [name, starts] of Object.entries(ENTRIES)) {
    files[`${name}.js`] = await script(config, name, starts)
  }
  if (config.icon) {
    let mark = await Deno.readFile(config.icon)
    for (let n of SIZES) files[`icon${n}.png`] = await png(mark, n)
  }
  await stop()
  for (let [name, bytes] of Object.entries(files)) {
    typeof bytes == 'string'
      ? await Deno.writeTextFile(`${dir}/${name}`, bytes)
      : await Deno.writeFile(`${dir}/${name}`, bytes)
  }
  return Object.keys(files)
}

if (import.meta.main) {
  let [from, dir] = Deno.args
  if (!from || !dir) {
    console.error('usage: build.ts <config.json> <outdir>')
    Deno.exit(2)
  }
  let config = configOf(JSON.parse(await Deno.readTextFile(from)))
  if (typeof config == 'string') {
    console.error(`${from}: ${config}`)
    Deno.exit(1)
  }
  if (config.icon) config.icon = resolve(dirname(from), config.icon)
  let wrote = await build(config, dir)
  console.log(`${dir}: ${wrote.join(' ')}`)
}
