import { watchReads } from '@yaks/file/io'
import * as system from '@yaks/process/system'
// Dependency observation at file and module-loading boundaries: each file
// read, and each module a file asks for as it runs, by `import()` or through
// @yaks/fp/imports. FFI calls never pass through either boundary, and no
// permission audit is produced.
import { registerHooks } from 'node:module'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { watchFills } from '@yaks/fp/fills'
import { watchImports } from '@yaks/fp/imports'
import { tested, written } from './find.ts'

/// path('file:///r/a%20b.ts', '/r') -> 'a b.ts'
/// path('/r/pkg/', '/r') -> 'pkg'
/// path('x/../y.json', '/r') -> 'y.json'
/// path('/r', '/r') -> '.'
/// path('/elsewhere/y.json', '/r') -> undefined
/// path('/r/.README.md.12.345.example.ts', '/r') -> undefined
/** A path a check names, from `root`; none outside it, or the runner's. */
export let path = (value: string, root: string): string | undefined => {
  let at = resolve(
    root,
    value.startsWith('file:') ? fileURLToPath(value) : value,
  )
  return at == root
    ? '.'
    : at.startsWith(`${root}/`) && !written(basename(at))
    ? at.slice(root.length + 1)
    : undefined
}

// Read past the doors `observe` wraps: this read is the runner's, no file's.
let readSource = Deno.readTextFileSync

// An `import … from`, `export … from` or bare `import` line, and its
// specifier. An `import type` is erased, so it loads nothing.
let STATIC =
  /^[ \t]*(?:import|export)\b(?!\s+type\b)(?:[^'"`;()=]*?\bfrom)?\s*(['"])([^'"\n]+)\1/gm

/// loads("import a from './a.ts'\nimport './b.ts'") -> new Set(['./a.ts', './b.ts'])
/// loads("export {\n  a,\n} from './a.ts'") -> new Set(['./a.ts'])
/// loads("import type { A } from './a.ts'\nlet b = () => import('./b.ts')") -> new Set()
/** The specifiers a module's source imports as it loads. */
export let loads = (source: string): Set<string> =>
  new Set(Array.from(source.matchAll(STATIC), (m) => m[2]))

// Every module asked for by `import()`, one already loaded too: the resolver
// sees each. It sees static imports as well, which the parent's source says,
// and the graph already holds. A page's example is the runner's file, in no
// graph, so what it imports is all the page's to keep.
let watchAsked = (
  listener: (url: string, parent: string) => void,
): () => void => {
  let parents = new Map<string, Set<string>>()
  let statics = (parent = '') => {
    if (!parents.has(parent)) {
      let source = ''
      try {
        if (parent.startsWith('file:')) source = readSource(new URL(parent))
      } catch { /* a module with no file, so none of it is known static */ }
      parents.set(parent, loads(source))
    }
    return parents.get(parent)!
  }
  let hooks = registerHooks({
    resolve: (specifier, context, next) => {
      let to = next(specifier, context)
      // What an installed package holds is the lockfile's to say.
      if (
        to.url.startsWith('file:') && !to.url.includes('/node_modules/') &&
        (written(basename(context.parentURL ?? '')) ||
          !statics(context.parentURL).has(specifier))
      ) listener(to.url, context.parentURL ?? '')
      return to
    },
  })
  return () => hooks.deregister()
}

/** A module's code asked for another as the runtime ran: `from` the module
 * holding the `import()`, or the call into @yaks/fp/imports ('' where the
 * stack names none), `to` what it asked for, and `at` the place among the
 * files marked of the one first seen asking (-1 before any). */
export type Ask = { from: string; to: string; at: number }

/** What a file depends on: what it was seen to read, and what it may have used
 * without asking. A runtime's files share every module that keeps what it
 * loaded, so a later file gets that module asking nothing: a file that loads
 * the asker has what was asked for before it ran, and what that asked for in
 * turn. `above` answers the paths that load a module statically, itself among
 * them. */
export let inherited = (
  reads: Map<string, string[]>,
  asks: Ask[],
  above: (module: string) => Set<string>,
): (file: string) => string[] => {
  let order = new Map([...reads.keys()].map((file, i) => [file, i]))
  // What loading each path may hand a file: the asks of the modules it loads.
  // One the stack named no module for is handed to every file.
  let behind = new Map<string, Ask[]>()
  let loose = asks.filter((a) => !a.from)
  for (let [from, made] of Map.groupBy(asks, (a) => a.from)) {
    if (!from) continue
    for (let path of above(from)) {
      let held = behind.get(path)
      if (held) held.push(...made)
      else behind.set(path, [...made])
    }
  }
  return (file) => {
    let at = order.get(file) ?? -1
    let got = new Set(reads.get(file))
    let take = (given: Ask[] = []) => {
      for (let a of given) if (a.at < at) got.add(a.to)
    }
    take(loose)
    take(behind.get(file))
    // A set's walk reaches what is added during it, so this follows each ask
    // to what that loads in turn.
    for (let path of got) take(behind.get(path))
    got.delete(file)
    return [...got].sort()
  }
}

// The one module that loads for its callers, and says so itself.
let DOOR = import.meta.resolve('@yaks/fp/imports')
let OWN = new Set([
  DOOR,
  ...['./main.ts', './load.ts'].map((m) => new URL(m, import.meta.url).href),
])

// The module that called into the door: the first on the stack that is neither
// it nor this one.
let caller = () =>
  new Error().stack?.match(/file:\/\/[^\s():]+/g)
    ?.find((url) => url != DOOR && url != import.meta.url)

/** Observe reads and loads, retaining one path per file. Restore the runtime's
 * doors after the run; wrappers preserve arguments, receiver, result and
 * exceptions. */
export let observe = (root: string = system.cwd()): {
  mark: (name: string) => void
  reads: () => Map<string, string[]>
  asks: () => Ask[]
  close: () => void
} => {
  let out = new Map<string, Set<string>>()
  let current: Set<string> | undefined
  let file = ''
  let record = (value: unknown) => {
    if (!current) return
    if (value instanceof URL) value = value.href
    if (typeof value != 'string') return
    let p = path(value, root)
    if (p && p != file) current.add(p)
  }
  let asked = new Map<string, Ask>()
  let at = -1
  let ask = (from: string, url: string) => {
    record(url)
    let to = path(url, root)
    if (!to) return
    let key = `${from}\0${to}`
    if (!asked.has(key)) asked.set(key, { from, to, at })
  }
  let names = [
    'readFile',
    'readFileSync',
    'readTextFile',
    'readTextFileSync',
    'readDir',
    'readDirSync',
    'open',
    'openSync',
    'stat',
    'statSync',
    'lstat',
    'lstatSync',
    'realPath',
    'realPathSync',
    'readLink',
    'readLinkSync',
    'copyFile',
    'copyFileSync',
  ] as const
  let restore = names.map((name) => {
    let original = Deno[name]
    // The overloads differ, but delegation leaves their signatures untouched.
    let door = Deno as unknown as Record<
      string,
      (...args: unknown[]) => unknown
    >
    door[name] = function (...args) {
      record(args[0])
      return Reflect.apply(original, this, args)
    }
    return () => {
      door[name] = original as typeof door[string]
    }
  })
  let offFile = watchReads(record)
  // A registry read is a load of what filled it. A test file's own entries are
  // its to take out again, so no other file depends on them. A registry is read
  // far more often than it is filled, so each filler is weighed once a file.
  let heard = new Set<string>()
  let offFills = watchFills((url) => {
    if (heard.has(url)) return
    heard.add(url)
    if (!tested(url)) record(url)
  })
  let off = watchImports((specifier) => {
    if (!specifier.startsWith('file:')) return
    let by = caller()
    // A page's example is the runner's file, whose ask is its own.
    let from = by ? path(by, root) : ''
    from == undefined ? record(specifier) : ask(from, specifier)
  })
  // The door's own `import()` is said by its callers above, the runner loads
  // files to run them and keeps none for another, and a parent that is no file
  // of this checkout is in no graph: each records the file alone.
  let offAsked = watchAsked((url, parent) => {
    let from = !OWN.has(parent) && parent.startsWith('file:')
      ? path(parent, root)
      : undefined
    from ? ask(from, url) : record(url)
  })
  return {
    mark: (name: string) => {
      file = name
      current = out.get(file) ?? new Set()
      heard.clear()
      out.set(file, current)
      at = [...out.keys()].indexOf(file)
    },
    reads: () => new Map([...out].map(([f, paths]) => [f, [...paths].sort()])),
    asks: () => [...asked.values()],
    close: () => {
      off()
      offAsked()
      offFills()
      offFile()
      restore.forEach((f) => f())
    },
  }
}
