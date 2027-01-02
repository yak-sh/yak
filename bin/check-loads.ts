// Which of a checkout's modules a set of entries loads, kept for the next run.
// Saying it afresh reads every module the entries reach, thousands for the
// Worker; what was said holds while each of those, and each manifest over
// them, still says its imports as it did (@yaks/testing/deps `said`), which a
// file's status answers for every one left alone.
import { GRAPH, graph, graphSeed, remembered, said } from '@yaks/testing/deps'
import { running } from './check-imports.ts'
import { load, stores, write } from '@yaks/testing/kept'

// A file's modified time and size, and what it said of its imports.
type Mark = [number, number, string]

/** What a run keeps: the entries asked of, and each file they load. */
export type Loads = { entries: string[]; files: Record<string, Mark> }

/** What saying it takes: a file's modified time and size (none when it is
 * gone), what it says of its imports, every module the entries reach, and the
 * store. */
export type Doors = {
  status: (path: string) => [number, number] | undefined
  said: (path: string) => Promise<string>
  reach: (entries: string[]) => Promise<string[]>
  read: () => Loads | undefined
  keep: (loads: Loads) => void
}

/// manifests(['packages/fp/mod.ts', 'bin/test.ts']) -> ['deno.json', 'deno.lock', 'package.json', 'packages/fp/package.json']
/** The files beside `modules` that decide how their imports resolve. */
export let manifests = (modules: string[]): string[] => [
  'deno.json',
  'deno.lock',
  'package.json',
  ...new Set(
    modules.flatMap((p) => {
      let home = /^(?:apps|packages|workers|plugins)\/[^/]+\//.exec(p)?.[0]
      return home ? [`${home}package.json`] : []
    }),
  ),
]

/** The files `entries` load: as kept, while that holds, else said afresh. */
export let loads = async (
  entries: string[],
  { status, said, reach, read, keep }: Doors,
): Promise<Set<string>> => {
  let mark = async (path: string): Promise<Mark> => {
    let [at, size] = status(path) ?? [0, -1]
    return [at, size, await said(path)]
  }
  let was = read()
  if (was && JSON.stringify(was.entries) == JSON.stringify(entries)) {
    let moved = Object.entries(was.files).filter(([path, [at, size]]) => {
      let now = status(path) ?? [0, -1]
      return now[0] != at || now[1] != size
    })
    let now = await Promise.all(
      moved.map(async ([path]) => [path, await mark(path)] as const),
    )
    if (now.every(([path, [, , says]]) => was.files[path][2] == says)) {
      if (now.length) {
        keep({ entries, files: { ...was.files, ...Object.fromEntries(now) } })
      }
      return new Set(Object.keys(was.files))
    }
  }
  let modules = await reach(entries)
  let files = await Promise.all(
    [...modules, ...manifests(modules)].map(async (p) =>
      [p, await mark(p)] as const
    ),
  )
  keep({ entries, files: Object.fromEntries(files) })
  return new Set(files.map(([path]) => path))
}

/** The doors of the checkout at `checkout`, keeping by `name`: every module
 * the entries reach, or with `ran` those they run (./check-imports.ts). */
export let doors = (
  checkout: string,
  name: string,
  ran = false,
): Doors => {
  let store = `${stores(checkout)}/loads-${name}.json`
  let base = `file://${checkout}/`
  return {
    status: (path) => {
      try {
        let s = Deno.statSync(`${checkout}/${path}`)
        return [s.mtime?.getTime() ?? 0, s.size]
      } catch {
        return undefined
      }
    },
    said,
    reach: async (entries) => {
      let info = await remembered(graph, GRAPH, graphSeed())(entries)
      if (!info) throw new Error(`Cannot say what ${name} entries load`)
      let run = ran &&
        running(info, entries.map((e) => new URL(e, base).href))
      return info.modules.flatMap(({ specifier }) =>
        (!run || run.has(specifier)) &&
          specifier.startsWith(base)
          ? [decodeURIComponent(specifier.slice(base.length))]
          : []
      )
    },
    read: () => {
      let kept = load(store) as Partial<Loads>
      return kept.files ? kept as Loads : undefined
    },
    keep: (all) => write(all, store),
  }
}
