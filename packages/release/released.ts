// A release directory on this machine, read as its app's stack needs it
// (./app-stack.ts): the words its vocab.json declares, its files as they
// stand, and its scripts as modules of their own as yaks.app releases them
// (@yaks/esbuild/hashed), compiled here, file by file with sucrase and package
// by package with native esbuild (@yaks/esbuild/compile), and kept on disk, so
// each page loads the same modules under the same map that yaks.app's does.
import type { VocabDoc } from '@yaks/vocab'
import type { Loaded } from '@yaks/blob'
import * as disk from '@yaks/file/io'
import { mint } from '@yaks/graph/identity'
import { read } from '@yaks/yaml'
import { pages, published } from '@yaks/platform/fingerprint'
import { manifest, VOCABS } from '@yaks/store/manifest'
import {
  type Hashed,
  hashedModules,
  type Modules,
  packFor,
} from '@yaks/esbuild/hashed'
import { Unpacked } from '@yaks/esbuild/packs'
import { script } from '@yaks/platform/file-rules'
import { LOCK } from '@yaks/platform/versions'
import { addressOf } from '@yaks/esbuild/file'
import type { Catalog } from '@yaks/esbuild'
import { dependencies } from '@yaks/esbuild/dependencies'
import type { Lent } from '@yaks/store/lent'

/** A release directory as its store reads it: its app's name, the
 * directory's own, its manifest as one document, and the manifest's value as
 * written (`source`, in `file`), which its commands are read from (./release.ts
 * `Release` is a release as its pages were built with it). */
export type Released = {
  name: string
  vocab: VocabDoc
  source: unknown
  file: string
}

// The folder in a release directory its store was once kept in, never served.
let KEPT = '.yak'

/** The release at `dir`: a directory without a manifest declares no words. */
export let release = async (dir: string): Promise<Released> => {
  let name = disk.basename(disk.resolve(dir))
  for (let file of VOCABS) {
    let text = await disk.readTextFile(disk.join(dir, file)).catch((e) => {
      if (disk.isNotFound(e)) return undefined
      throw e
    })
    if (text !== undefined) {
      let vocab = manifest(text, file)
      return { name, vocab, source: text.trim() ? read(text, file) : {}, file }
    }
  }
  return { name, vocab: {}, source: {}, file: VOCABS[0] }
}

/** A file of the release at `dir`, by its path from the directory
 * (`/index.html`), versioned by when it last changed; null where there is
 * none, the path names a folder, or it is in `.yak/`, where this machine
 * once kept the release's store. */
export let reader =
  (dir: string) => async (path: string): Promise<Loaded | null> => {
    if (path.split('/')[1] == KEPT) return null
    let file = disk.join(dir, path)
    let info = await disk.stat(file).catch((e) => {
      if (disk.isNotFound(e) || disk.isNotADirectory(e)) return null
      throw e
    })
    if (!info || info.isDirectory) return null
    let bytes = new Uint8Array(await disk.readFile(file))
    return {
      bytes,
      version: `${info.mtime?.getTime().toString(36)}-${info.size}`,
    }
  }

/** A byte store in the folder `dir`, by key, each written whole before it
 * is seen. */
export let folder = (dir: string): Modules['store'] => {
  let at = (key: string) => disk.join(dir, ...key.split('/'))
  let read = async (key: string) => {
    try {
      return new Uint8Array(await disk.readFile(at(key)))
    } catch (e) {
      if (disk.isNotFound(e) || disk.isNotADirectory(e)) return null
      throw e
    }
  }
  return {
    read,
    has: async (key) => (await read(key)) != null,
    put: async (key, bytes) => {
      let file = at(key)
      await disk.mkdir(disk.dirname(file), { recursive: true })
      let tmp = `${file}.${mint()}`
      await disk.writeFile(tmp, bytes)
      await disk.rename(tmp, file)
    },
  }
}

/** The toolkit catalog in a file, read once; none is empty. */
export let catalogIn = (file?: string): () => Promise<Catalog> => {
  let read: Promise<Catalog> | undefined
  return () =>
    read ??= file
      ? disk.readTextFile(file).then(JSON.parse)
      : Promise.resolve({})
}

// Folders a release's scripts are never in.
let SKIPPED = new Set([KEPT, 'node_modules', '.git'])

/** What `hashedModules` reads of the release at `dir`: which files it holds,
 * and the address of each script, package manifest and lock. */
export let sourcesIn = async (dir: string): Promise<Record<string, string>> => {
  let files: Record<string, string> = {}
  let walk = async (path: string) => {
    for await (let entry of disk.readDir(disk.join(dir, path))) {
      let at = path ? `${path}/${entry.name}` : entry.name
      if (entry.isDirectory) {
        if (!SKIPPED.has(entry.name)) await walk(at)
      } else if (entry.isFile) {
        files[at] = script.test(at) || at == 'package.json' || at == LOCK
          ? await addressOf(await disk.readTextFile(disk.join(dir, at)))
          : ''
      }
    }
  }
  await walk('')
  return files
}

/** The release at `dir`'s scripts as modules, compiled in this process and
 * kept in `kept`: what they are as the directory stands, each read after
 * the one before, whose modules are taken at their word. `origin` is where the
 * app's pages find its package modules, such as `/menu`, below which `/__m/`
 * answers. */
export let modulesOf = (
  dir: string,
  kept: string,
  catalog?: () => Promise<Catalog>,
  origin = '',
): NonNullable<Lent['modules']> => {
  let store = folder(kept)
  let modules: Modules = {
    compile: async (path, source, options) =>
      (await import('@yaks/esbuild/strip')).compiled(path, source, options),
    store,
    pack: async (job) =>
      (await import('@yaks/esbuild/compile')).compilePackage({
        package: job,
        origin: '',
      }),
    catalog: catalog ?? catalogIn(),
    bundle: async (job) => {
      let { packModules, Unpackable } = await import('@yaks/esbuild/pack')
      return await packModules(job).catch((e) => {
        throw e instanceof Unpackable ? new Unpacked(e.message) : e
      })
    },
    origin,
    pages,
    published,
  }
  let previous: Hashed | null = null
  return {
    store,
    // A page here waits for its pack the first time: nothing is live before
    // it is asked for.
    pack: (roots, assets) => packFor(modules, roots, assets),
    hashed: async () => {
      let files = await sourcesIn(dir)
      let pkg = files['package.json'] &&
        await disk.readTextFile(disk.join(dir, 'package.json'))
      // A @yaks package compiles from a catalog, which this host may lack.
      if (
        Object.values(dependencies(pkg || null)).includes('platform') &&
        !Object.keys(await modules.catalog()).length
      ) return previous = null
      let made = await hashedModules(
        modules,
        files,
        (path) => disk.readTextFile(disk.join(dir, path)),
        previous,
      )
      return previous = made
    },
  }
}
