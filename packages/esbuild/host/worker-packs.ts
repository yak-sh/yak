// A release's module workers packed (T-12729). No import map reaches a
// worker, so it is packed from its linked modules (@yaks/esbuild/link), whose
// specifiers are already addresses: the pack runs what the linked worker
// would, in one file and what it loads later. The pack is served at the
// worker's own path, where only `?v=` differs, so the worker's `location` and
// `import.meta.url` stay its own, and the page's pack (./hashed.ts
// `packsFor`) starts its worker by the pack's name in place of the linked
// one's. A page without a pack starts the linked worker, as does one whose
// worker will not pack.
import { addressOf, APP_MODULES, type Kept, reached } from '../file.ts'
import {
  type Linking,
  linkNames,
  own,
  packageAt,
  relativeTo,
  resolver,
  rewritten,
  specifiersOf,
  stem,
} from '../link.ts'
import { moved } from '../module-url.ts'
import type { Packed, PackJob } from '../pack.ts'
import type { Pack, Packing } from './built.ts'
import { keptPack, PACKS, Unpacked } from './packs.ts'

/** What a worker's pack makes, as a number: raise it, and `PACKER`
 * (@yaks/esbuild/file), whose packs name these, whenever the same linked
 * modules would pack to other bytes. */
export let WORKER_PACKER = 1

// Stands for the running file's `import.meta.url` while esbuild packs: the
// packer writes each module's address from the app's root, and a worker's
// files are served beside the worker. esbuild keeps a global's name.
let HERE = '__yaks_worker_url'

/** `code`, a worker's module, with its `import.meta.url` read as `at`, its
 * address from the worker. One that does not parse is left for the packer to
 * refuse. */
export let hereIn = (code: string, at: string): string => {
  try {
    return moved(code, () => `new URL(${JSON.stringify(at)},${HERE}).href`)
  } catch {
    return code
  }
}

/** The files of the pack of the worker at `path`, each by its kept name, and
 * its text naming the others by theirs, all served from the worker's folder.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let { name, files } = await workerFiles('w/grow.ts', {
 *   entries: { 'w/grow.ts': 'pack-0.js' },
 *   files: {
 *     'pack-0.js': 'import("./chunk-a.js");import("./api/client.js")',
 *     'chunk-a.js': 'let a=1',
 *   },
 *   links: {},
 * })
 * let chunk = files['chunk-a.js'].name
 * assertEquals(files['pack-0.js'], {
 *   name,
 *   code: `import("./chunk-a.js?v=${chunk}");import("../api/client.js")`,
 * })
 * ```
 */
export let workerFiles = async (
  path: string,
  packed: Packed,
): Promise<
  { name: string; files: Record<string, { name: string; code: string }> }
> => {
  let holds = (spec: string) =>
    spec.startsWith('./') && Object.hasOwn(packed.files, spec.slice(2))
  // What the pack does not hold is written from the app's root.
  let texts = Object.fromEntries(
    Object.entries(packed.files).map(([file, code]) => [
      `./${file}`,
      rewritten(
        code.replaceAll(HERE, 'import.meta.url'),
        (spec) =>
          spec.startsWith('./') && !holds(spec)
            ? relativeTo(path, spec.slice(2))
            : undefined,
      ),
    ]),
  )
  let digests = Object.fromEntries(
    await Promise.all(
      Object.entries(texts).map(async ([node, code]) => [
        node,
        await addressOf(`${path}\0${code}`),
      ]),
    ),
  )
  let edges = Object.fromEntries(
    Object.entries(texts).map(([node, code]) => [
      node,
      Object.fromEntries(
        specifiersOf(code).filter(holds).map((spec) => [spec, spec]),
      ),
    ]),
  )
  let entry = `./${packed.entries[path]}`
  let names = await linkNames(
    Object.keys(texts),
    edges,
    (node) => digests[node],
    () => true,
  )
  let self = `./${encodeURIComponent(path.split('/').pop()!)}`
  let at = (node: string) =>
    `${node == entry ? self : node}?v=${names.get(node)}`
  return {
    name: names.get(entry)!,
    files: Object.fromEntries(
      Object.entries(texts).map(([node, code]) => [node.slice(2), {
        name: names.get(node)!,
        code: rewritten(code, (spec) => holds(spec) ? at(spec) : undefined),
      }]),
    ),
  }
}

// A linked module names another of the app's by its linked name, where the
// packer reads each by its path.
let unnamed = (code: string) =>
  rewritten(
    code,
    (spec) =>
      spec.startsWith('.') ? spec.replace(/\?v=[a-f0-9]{64}$/, '') : undefined,
  )

let NONE: Pick<Linking, 'workers' | 'specs' | 'linked'> = {
  workers: {},
  specs: {},
  linked: {},
}

/** `code` starting each worker by its pack's name, where `packs` holds one
 * for its linked module's. */
/// restartedAt('new URL("./a.ts?v=l1&b=2")', new Map([['l1', 'p1']])) -> 'new URL("./a.ts?v=p1&b=2")'
export let restartedAt = (
  code: string,
  packs: ReadonlyMap<string, string>,
): string => {
  for (let [linked, packed] of packs) {
    code = code.replaceAll(`?v=${linked}`, `?v=${packed}`)
  }
  return code
}

/** Each worker `linking` linked, by its linked module's name, and the name of
 * its pack's first file: the one kept, else made now by `bundle` and its files
 * kept before its record. A worker that will not pack is left out, and its
 * refusal kept. A worker's linked name says everything it reaches, so it is
 * packed once, whichever release or page asks. One that starts another starts
 * that one's pack, unless each reaches the other. `read` is a kept module's
 * text, by its address or `./<path>`, and name. */
export let workerPacks = (
  { store, bundle }: {
    store: Kept
    bundle: (job: PackJob['pack']) => Promise<Packed>
  },
  linking: Linking | undefined,
  imports: Readonly<Record<string, string>>,
  read: (node: string, name: string) => Promise<string>,
): Promise<Map<string, string>> => {
  let { workers, specs, linked } = linking ?? NONE
  let paths = Object.keys(workers)
  let nodes = Object.keys(specs)
  let resolve = resolver(
    new Set(nodes.filter(own).map((node) => node.slice(2))),
    imports,
  )
  let graph = Object.fromEntries(
    Object.entries(specs).map(([node, said]) => [
      node,
      said.flatMap((spec) => resolve(node, spec) ?? []),
    ]),
  )
  let reach = new Map(
    paths.map((path) => [path, new Set(reached(graph, {}, [`./${path}`]))]),
  )
  let reaches = (from: string, to: string) => reach.get(from)!.has(`./${to}`)

  let make = async (path: string): Promise<Packing> => {
    let inner = await named(
      paths.filter((to) => reaches(path, to) && !reaches(to, path)),
    )
    let modules: Record<string, string> = {}
    let packages: Record<string, string> = {}
    await Promise.all([...reach.get(path)!].map(async (node) => {
      let name = linked[node] ?? stem(node)
      if (own(node)) {
        let file = node.slice(2)
        let at = relativeTo(path, file).split('/').map(encodeURIComponent)
        modules[file] = hereIn(
          unnamed(restartedAt(await read(node, name), inner)),
          at.join('/'),
        )
      } else {
        let at = packageAt(node, name)
        packages[at] = hereIn(await read(at, name), at)
      }
    }))
    let packed
    try {
      packed = await bundle({
        roots: [path],
        modules,
        packages,
        imports: Object.fromEntries(
          Object.keys(packages).map((at) => [at, at]),
        ),
      })
    } catch (e) {
      if (e instanceof Unpacked) return { refused: e.message }
      throw e
    }
    let { files } = await workerFiles(path, packed)
    await Promise.all(
      Object.values(files).map(({ name, code }) =>
        store.put(`${APP_MODULES}${name}.js`, new TextEncoder().encode(code))
      ),
    )
    return {
      entries: packed.entries,
      files: Object.fromEntries(
        Object.entries(files).map(([file, { name }]) => [file, name]),
      ),
      links: packed.links,
    } satisfies Pack
  }

  let asked = new Map<string, Promise<Packing>>()
  let pack = (path: string) => {
    let had = asked.get(path)
    if (had) return had
    let asking = (async () => {
      let key = await addressOf(
        JSON.stringify(['worker', WORKER_PACKER, workers[path]]),
      )
      let kept = await keptPack({ store }, key)
      if (kept) return kept
      let made = await make(path)
      await store.put(
        `${PACKS}${key}.json`,
        new TextEncoder().encode(JSON.stringify(made)),
      )
      return made
    })()
    asked.set(path, asking)
    return asking
  }
  let named = async (paths: string[]) =>
    new Map(
      (await Promise.all(paths.map(async (path) => {
        let made = await pack(path)
        return 'files' in made
          ? [[workers[path], made.files[made.entries[path]]] as const]
          : []
      }))).flat(),
    )
  return named(paths)
}
