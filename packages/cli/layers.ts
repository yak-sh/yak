// Fewer, larger shared chunks for bundles made together (./local-page.ts
// `split`). esbuild writes a chunk for every set of entries that reach the
// same modules, so eleven page scripts shared 96 chunks, most under 4 KB, and
// a phone fetched dozens of them for one page. Here those chunks become
// layers: the entries are taken smallest first, and each one's layer is what
// it reaches that no layer before it holds. An entry loads at most one layer
// for each entry no larger than itself, and a little code it does not use.
//
// A layer imports only layers before it, so they load in order and never in a
// circle. A chunk holding an entry's own module, which another entry imports,
// stays a layer alone: an entry acts as it runs, and a page that did not ask
// for it must not run it.
import { context, type PluginBuild } from 'esbuild'
import { createHash } from 'node:crypto'
import { CHUNK, finished } from './page.ts'

/** What esbuild's metafile says of one file it wrote. */
export type Output = {
  bytes: number
  entryPoint?: string
  exports: string[]
  inputs: Record<string, unknown>
  imports: { path: string; kind: string; external?: boolean }[]
}

let plain = (path: string) => path.replace(/^\//, '')

/** The chunks each layer holds, in the order they load: `entries` are the
 * outputs asked for by name, and `outputs` all of them by path. */
export let layered = (
  outputs: Record<string, Output>,
  entries: string[],
): string[][] => {
  let reach = (from: string, found = new Set<string>()) => {
    for (let { path, kind, external } of outputs[from].imports) {
      let to = plain(path)
      if (external || kind == 'dynamic-import' || found.has(to)) continue
      if (!outputs[to] || outputs[to].entryPoint) continue
      reach(to, found)
      found.add(to)
    }
    return found
  }
  let size = (of: Set<string>) =>
    [...of].reduce((n, name) => n + outputs[name].bytes, 0)
  let sized = (names: string[]) =>
    names.map((name) => reach(name)).sort((a, b) => size(a) - size(b))
  // What only an `import()` opens comes after every entry's.
  let later = Object.keys(outputs)
    .filter((name) => outputs[name].entryPoint && !entries.includes(name))
  let own = new Set(entries.map((name) => outputs[name].entryPoint))
  let acts = (name: string) =>
    Object.keys(outputs[name].inputs).some((input) => own.has(input))
  let held = new Set<string>()
  return [...sized(entries), ...sized(later)].flatMap((reached) => {
    let fresh = [...reached].filter((name) => !held.has(name))
    for (let name of fresh) held.add(name)
    // `fresh` is in the order it loads. What needs an entry's own module comes
    // after it; the rest of the shared code comes first, as one.
    let leads = (name: string) =>
      acts(name) ||
      [...reach(name)].some((to) => fresh.includes(to) && acts(to))
    let layers = [fresh.filter((name) => !leads(name))]
    let run: string[] = []
    for (let name of fresh.filter(leads)) {
      if (acts(name)) layers.push(run, [name]), run = []
      else run.push(name)
    }
    return [...layers, run].filter((layer) => layer.length)
  })
}

/** Merge a split build's chunks into layers: each entry's code by its name,
 * and each layer's by its path, named by its bytes and those it loads. */
export let merged = async (
  texts: Map<string, string>,
  outputs: Record<string, Output>,
  entries: string[],
  signal?: AbortSignal,
): Promise<
  { entries: Record<string, string>; chunks: Record<string, string> }
> => {
  let layers = layered(outputs, entries)
  let opened = Object.keys(outputs)
    .filter((name) => outputs[name].entryPoint && !entries.includes(name))
  let home = new Map(layers.flatMap((l, i) => l.map((name) => [name, i])))
  let order = new Map([...home.keys()].map((name, i) => [name, i]))
  // Until every file's bytes are known, each is named by its place.
  let held = (i: number) => `/${CHUNK}.@${i}.js`
  let exported = (name: string) => {
    let n = order.get(name)
    return outputs[name].exports.map((e) => [e, `c${n}_${e}`])
  }
  // A file's text with what it takes from other layers asked of each once, where
  // it first did, under the names that layer gives.
  let linked = (at: string) => {
    let asked = new Map<number, string[]>()
    let text = texts.get(at)!.replace(
      /import(?:\{([^}]*)\}from)?"\/([^"]+)";/g,
      (whole, names: string | undefined, to: string) => {
        let layer = home.get(to)
        if (layer == null || layer == home.get(at)) return whole
        let first = !asked.has(layer)
        if (first) asked.set(layer, [])
        for (let name of names?.split(',').filter(Boolean) ?? []) {
          let [from, local = from] = name.split(' as ')
          asked.get(layer)!.push(`c${order.get(to)}_${from} as ${local}`)
        }
        return first ? `import"${held(layer)}";` : ''
      },
    )
    for (let [layer, names] of asked) {
      if (!names.length) continue
      text = text.replace(
        `import"${held(layer)}";`,
        () => `import{${names}}from"${held(layer)}";`,
      )
    }
    return text
  }
  let plugin = {
    name: 'layers',
    setup(build: PluginBuild) {
      build.onResolve(
        { filter: /.*/ },
        ({ path, kind, importer, namespace }) => {
          if (kind == 'entry-point') {
            let [, to, name] = /^(\w+):(.*)$/.exec(path)!
            return { path: name, namespace: to }
          }
          let to = plain(path)
          if (!texts.has(to)) return { path, external: true }
          if (kind == 'dynamic-import') {
            return {
              path: held(layers.length + opened.indexOf(to)),
              external: true,
            }
          }
          if (namespace != 'layer' && home.get(to) != home.get(importer)) {
            return { errors: [{ text: `${importer} takes ${to} unlinked` }] }
          }
          return { path: to, namespace: 'made' }
        },
      )
      build.onLoad({ filter: /.*/, namespace: 'made' }, ({ path }) => ({
        contents: linked(path),
        loader: 'js',
      }))
      // Two chunks may export one name, so a layer gives each its own.
      build.onLoad({ filter: /.*/, namespace: 'layer' }, ({ path }) => ({
        contents: layers[Number(path)].map((name) => {
          let names = exported(name).map(([from, as]) => `${from} as ${as}`)
          return `import"/${name}";export{${names}}from"/${name}";`
        }).join('\n'),
        loader: 'js',
      }))
    },
  }
  let build = await context({
    absWorkingDir: '/',
    entryPoints: Object.fromEntries([
      ...layers.map((_, i) => [`${i}`, `layer:${i}`]),
      ...opened.map((name, i) => [`${layers.length + i}`, `made:${name}`]),
      ...entries.map((name, i) => [`entry-${i}`, `made:${name}`]),
    ]),
    plugins: [plugin],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'esnext',
    minify: true,
    write: false,
    outdir: '/',
    logLevel: 'silent',
  })
  let files = new Map(
    (await finished(build, signal)).outputFiles!.map(({ path, text }) => [
      path.replace(/^.*\//, '').replace(/\.js$/, ''),
      text,
    ]),
  )
  let HELD = new RegExp(`/${CHUNK}\\.@(\\d+)\\.js`, 'g')
  // A file and one it opens later may name each other, so a name is of the
  // bytes of all a file leads to.
  let leads = (at: string, found = new Set<string>()) => {
    if (found.has(at)) return found
    found.add(at)
    for (let [, to] of files.get(at)!.matchAll(HELD)) leads(to, found)
    return found
  }
  let names = new Map(
    [...files.keys()].filter((at) => !at.startsWith('entry-')).map((at) => {
      let hash = createHash('sha256')
      for (let to of leads(at)) hash.update(files.get(to)!)
      return [at, `${CHUNK}.${hash.digest('hex').slice(0, 10)}.js`]
    }),
  )
  let code = (at: string) =>
    files.get(at)!.replace(HELD, (_, to) => '/' + names.get(to))
  return {
    entries: Object.fromEntries(
      entries.map((name, i) => [name, code(`entry-${i}`)]),
    ),
    chunks: Object.fromEntries(
      [...names].map(([at, name]) => [name, code(at)]),
    ),
  }
}
