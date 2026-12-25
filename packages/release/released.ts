// A release directory opened on this machine as its app's store: the words
// its vocab.json declares, over the plugins yaks.app composes an app's store
// from (./config.ts `appConfig`), with the store's own `yak/*` plugins
// resolved to this package's facets (./facets.ts) and lent the store as a
// host that keeps no ledger beside it does (./lent.ts `bare`). Its commands
// run through @yaks/tools and its effects through @yaks/effects, as on any
// host @yaks/cli composes, and @yaks/api's doors answer for it.
//
// The release's own files answer at its addresses through the `yak/files`
// routes facet (./files-routes.ts), read from the directory as it stands; the
// forms its pages link at `./api/form/<name>` through @yaks/forms/routes; the
// files its pages upload at `./api/blob` through @yaks/blob's app door
// (@yaks/blob/routes); and
// the client its pages import at `./api/client.js` through @yaks/store
// (./client-routes.ts), which answers its doors in the page's wire, with the
// store's own beside them under `/api`, and
// its commands (./app-commands.ts `commandsOf`) are the store's own tools,
// called through its runner as any host's are.
// Of the effects the store's plugins declare it runs @yaks/builders's and
// @yaks/documents's, which reads an upload with no
// model but the one `--model` names, for scans, pictures and questions; the
// rest are yaks.app's Cloudflare work, which owes no
// run here.
//
// Its scripts are modules of their own as yaks.app releases them
// (./hashed.ts): compiled here, file by file with sucrase and package by
// package with native esbuild (@yaks/esbuild/compile), and kept on disk, so
// each page loads the same modules under the same map that yaks.app's does.
import { compose, facet, type Role, type Served } from '@yaks/cli/host'
import { type Config, configured, type Plug } from '@yaks/host/config'
import { taking, wordsOf } from '@yaks/host/words'
import type { Load } from '@yaks/host'
import type { VocabDoc } from '@yaks/vocab'
import type { Loaded } from '@yaks/blob'
import * as disk from '@yaks/file/io'
import { mint } from '@yaks/graph/identity'
import { faulted, toolEid } from '@yaks/tools/result'
import { commands } from '@yaks/tools/declared'
import { read } from '@yaks/yaml'
import { commandsOf } from '@yaks/connector/app-commands'
import { appConfig } from '@yaks/platform/config'
import { resolved } from '@yaks/platform/facets'
import { local, raster, seeing } from '@yaks/documents/document-local'
import { completions, type Server } from '@yaks/openai/completions'
import { bare, lends } from '@yaks/store/lent'
import { pages, published } from '@yaks/platform/fingerprint'
import { appDocs, manifest, owned, owns, VOCABS } from '@yaks/store/manifest'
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
import type { AppRunner } from '@yaks/host/app-runner'
import type { LocalApps } from '@yaks/native/app-runner'
import type { Calling } from '@yaks/store/door'
import { localWorker, outbound } from './local-worker.ts'
import { workerIn } from './released-worker.ts'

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

/** Where a release's store lives and answers. */
export type Placing = {
  /** the SQLite file, or `:memory:` (default `.yak/store.db` in the
   * release directory) */
  db?: string
  port?: number
  hostname?: string
  /** a vision model that reads scanned PDFs and pictures uploaded to the
   * release and answers questions about its documents, each costing its
   * tokens: an OpenAI-compatible server that asks no key, and the model's name
   * there (default none, so scans are left unread and questions refused) */
  model?: Server
  /** where compiled modules are kept (default `.yak/modules` in the release
   * directory); one folder shared by releases compiles each file and
   * package once for all of them */
  modules?: string
  /** the toolkit catalog @yaks dependencies compile from, a JSON file
   * (bin/compiler-packages.ts writes yaks.app's); without one, a release
   * that names a @yaks package loads its scripts as written */
  catalog?: string
  /** run the release's own worker (default no). Only for code this machine's
   * owner trusts: it runs without the process's permissions, but nothing
   * bounds the memory it takes or the addresses it calls */
  worker?: boolean
}

/** Makes the runner of a release's worker from what this host resolves for
 * it (@yaks/native/app-runner `appRunner`). */
export type Running = (apps: LocalApps<Calling>) => AppRunner<Calling>

// The folder in a release directory its store is kept in.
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

// The plugins of an app's store whose own doors a release answers beside
// its pages, as yaks.app answers them under the app's `/api/`: its document
// search and questions, and its forms.
let DOORS = ['@yaks/documents', '@yaks/forms']
let doors = (plug: Plug): Plug =>
  typeof plug != 'string' && DOORS.includes(plug.use)
    ? { ...plug, facets: [...plug.facets ?? [], 'routes'] }
    : plug

/** What a release's store composes: an app's store with its own doors,
 * its files, behind its own worker where that runs, its file door and its
 * pages' client, and @yaks/api's doors to answer for it. */
export let releaseConfig = (
  { worker, modules: _, catalog: __, model: ___, ...at }:
    & Placing
    & { db: string },
): Config => ({
  ...at,
  plugins: [
    ...appConfig.plugins!.map(doors),
    worker ? 'yak/worker' : 'yak/files',
    { use: '@yaks/blob', facets: ['routes'], with: { app: true } },
    { use: '@yaks/store', facets: ['routes'] },
    // A page's client finds its store's doors beside itself, at `./api/`.
    // The store's own plugins already bring its graph facet.
    {
      use: '@yaks/api',
      facets: ['vocab', 'tools', 'routes'],
      with: { under: '/api' },
    },
  ],
})

/** A file of the release at `dir`, by its path from the directory
 * (`/index.html`), versioned by when it last changed; null where there is
 * none, the path names a folder, or it is in `.yak/`, where this machine
 * keeps the release's store. */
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

// The toolkit catalog in a file, read once; none is empty.
let catalogIn = (file?: string) => {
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
 * the one before, whose modules are taken at their word. */
export let modulesOf = (
  dir: string,
  kept: string,
  catalog?: string,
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
    catalog: catalogIn(catalog),
    bundle: async (job) => {
      let { packModules, Unpackable } = await import('@yaks/esbuild/pack')
      return await packModules(job).catch((e) => {
        throw e instanceof Unpackable ? new Unpacked(e.message) : e
      })
    },
    origin: '',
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
        !catalog &&
        Object.values(dependencies(pkg || null)).includes('platform')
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

/** The release at `dir` opened for `roles`. `load` is how a plugin's subpath
 * becomes a module (default @yaks/cli's), so a test can hand it modules, and
 * `running` what runs its worker where `at.worker` asks (default a Deno
 * Worker for each request). */
export let opened = async (
  dir: string,
  roles: readonly Role[],
  at: Placing = {},
  load: Load = facet,
  running?: Running,
): Promise<Served> => {
  let { name, vocab, source, file: manifestFile } = await release(dir)
  let db = at.db ?? disk.join(dir, KEPT, 'store.db')
  let config = releaseConfig({ ...at, db })
  let docs = appDocs(vocab)
  // Its permission and owner names resolve in the words the store composes,
  // or the release is refused in one sentence before its store opens, as a
  // deploy of it is.
  if (owns(vocab)) {
    let vocabs = await taking(configured(config), 'vocab', resolved(load))
    owned(wordsOf(vocabs, docs).vocab, manifestFile)
  }
  let file = reader(dir)
  // The worker's doors are this host's own, asked once it is composed.
  let host: Served | undefined
  let runner = at.worker
    ? (running ?? (await import('@yaks/native/app-runner')).appRunner)({
      load: workerIn(
        file,
        async () => Object.keys(await sourcesIn(dir)),
        catalogIn(at.catalog),
      ),
      outbound: outbound(
        (req) => host!.handler!(req),
        (input, init) => (host?.fetch ?? fetch)(input, init),
      ),
    })
    : undefined
  let worker = runner && localWorker({
    name,
    runner,
    report: (error) => host?.report?.(error),
  })
  let ask = at.model && completions(at.model)
  let converter = ask ? seeing(ask) : local
  let lend = lends({
    ...bare(name, vocab),
    file,
    worker,
    modules: modulesOf(
      dir,
      at.modules ?? disk.join(dir, KEPT, 'modules'),
      at.catalog,
    ),
  })
  return host = await compose(config, roles, resolved(load), {
    appRunner: runner,
    docs,
    // Checked against every component the store knows, as a deploy checks
    // them, once the store's words are composed.
    tools: (host) =>
      commands(
        commandsOf(source, vocab, name, host.graph.vocab.all, manifestFile),
        worker?.command,
      ),
    // An upload is read on this machine; a scan or picture is read, and a
    // question about the documents answered, by the model lent.
    options: (plugin, own) => ({
      ...lend(plugin, own),
      ...plugin == '@yaks/documents' ? { converter, answer: ask, raster } : {},
    }),
  })
}

/** The release at `dir` served through @yaks/api's `serve`, until it stops or
 * `stopping` aborts: whether it answered without a fault. */
export let serve = async (
  dir: string,
  at: Placing = {},
  stopping?: AbortSignal,
): Promise<boolean> => {
  let host = await opened(dir, ['graph', 'effects', 'web'], at)
  let stop = () => host.stop()
  stopping?.addEventListener('abort', stop, { once: true })
  try {
    await host.runner.ensure(['serve'])
    let eid = mint()
    let landed = await host.runner.call({
      entity: { eid },
      call: { to: toolEid('serve'), args: {} },
    })
    return !faulted(landed, eid)
  } finally {
    stopping?.removeEventListener('abort', stop)
    await host.close()
  }
}
