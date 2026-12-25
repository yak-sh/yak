import { watchReads } from '@yaks/file/io'
import * as system from '@yaks/process/system'
// Dependency observation at file and module-loading boundaries: each file
// read, and each module a file asks for as it runs, by `import()` or through
// @yaks/fp/imports. FFI calls never pass through either boundary, and no
// permission audit is produced.
import { registerHooks } from 'node:module'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { watchImports } from '@yaks/fp/imports'
import { written } from './find.ts'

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
// and the graph already holds.
let watchAsked = (listener: (url: string) => void): () => void => {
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
        !statics(context.parentURL).has(specifier)
      ) listener(to.url)
      return to
    },
  })
  return () => hooks.deregister()
}

/** Observe only reads, retaining one path per file. Restore the runtime's doors
 * after the run; wrappers preserve arguments, receiver, result and exceptions. */
export let observe = (root: string = system.cwd()): {
  mark: (name: string) => void
  reads: () => Map<string, string[]>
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
  let off = watchImports((specifier) => {
    if (specifier.startsWith('file:')) record(specifier)
  })
  let offAsked = watchAsked(record)
  return {
    mark: (name: string) => {
      file = name
      current = out.get(file) ?? new Set()
      out.set(file, current)
    },
    reads: () => new Map([...out].map(([f, paths]) => [f, [...paths].sort()])),
    close: () => {
      off()
      offAsked()
      offFile()
      restore.forEach((f) => f())
    },
  }
}
