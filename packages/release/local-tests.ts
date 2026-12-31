// `yak release test` (./cli.ts): an app's tests over its release directory on
// this machine, as yaks.app's app_test runs them (./app-test-run.ts). Each test
// file has a store of its own in memory, the app's child stack composed without
// its effects, so nothing it writes is kept and nothing is sent; the file and
// the app's worker run in a process that is denied every permission.
import { api } from '@yaks/api'
import { compose, type Served } from '@yaks/cli/host'
import { evaluator } from '@yaks/code-mode/deno'
import type { Evaluate } from '@yaks/code-mode'
import type { Door } from '@yaks/durable-object/door'
import { readDoors } from '@yaks/effects'
import * as disk from '@yaks/file/io'
import { type Graph, mint } from '@yaks/graph'
import type { App, Space } from '@yaks/platform/directory-types'
import { storeName } from '@yaks/platform/names'
import { whole } from '@yaks/query'
import { configured, sourceOf } from '@yaks/store/app-worker-config'
import { doorOf } from '@yaks/store/door'
import { fromKernel } from '@yaks/store/kernel-door'
import { refuse } from '@yaks/tools/arguments'
import type { VocabDoc } from '@yaks/vocab'
import { holding, speaking } from './app-stack.ts'
import { suiteRan } from './app-test-run.ts'
import { type Ran, testPaths } from './app-tests.ts'
import { bundled } from './released-worker.ts'
import { catalogIn, reader, release, sourcesIn } from './released.ts'

/** What a run is told beside its directory. */
export type Trying = {
  /** the test files to run (default all) */
  paths?: string[]
  /** who may open the app (default `private`) */
  access?: string
  /** the toolkit catalog @yaks dependencies compile from, a JSON file */
  catalog?: string
  /** what runs each file's modules (default a process of its own, denied
   * every permission) */
  evaluate?: Evaluate
}

// The doors of a child that only its own platform reaches: the words its app
// declares, reads of every row, and writes no guard holds.
let kernelDoor = (graph: Graph, manifest: VocabDoc) => {
  let trusted: Graph = {
    ...graph,
    apply: (rows, opts) => graph.apply(rows, { ...opts, trusted: true }),
  }
  let door = api({
    graph,
    trust: () => ({ graph: trusted, actor: null }),
    trusted: readDoors,
  })
  return async (req: Request): Promise<Response> => {
    let { pathname, searchParams } = new URL(req.url)
    if (pathname == '/vocab') return Response.json(manifest)
    if (pathname != '/query') return await door(req)
    return Response.json(
      await graph.read(whole(searchParams.get('q')!), {
        administrative: true,
        graves: searchParams.get('graves') == '1',
      }),
    )
  }
}

/** Runs the tests of the app in the release directory `dir`. */
export let testsRan = async (
  dir: string,
  { paths: asked, access = 'private', catalog: file, evaluate }: Trying = {},
): Promise<Ran> => {
  let from = disk.resolve(dir)
  let { name: slug, vocab: manifest } = await release(from)
  let paths = Object.keys(await sourcesIn(from))
  let suite = testPaths(paths, asked)
  let missing = asked?.filter((path) => !suite.includes(path)) ?? []
  if (missing.length) {
    throw refuse('missing', `No test file at ${missing.join(', ')}`)
  }
  if (!suite.length) {
    throw refuse('missing', `${dir} has no files named *_test.ts or *_test.js`)
  }
  let load = reader(from)
  let read = async (path: string) => {
    let found = await load(`/${path}`)
    return found && new Uint8Array(found.bytes)
  }
  let { config, refused } = await configured(read)
  if (refused.length) throw refuse('arguments', refused.join('\n'))
  let main = sourceOf(config, (path) => paths.includes(path))

  let space = { eid: mint(), slug: 'local' } as Space
  let app = { eid: mint(), slug, access, version: 0 } as App
  let person = mint()
  let name = storeName(space, app)
  let catalog = catalogIn(file)
  let run = evaluate ?? evaluator()
  let stores = new Map<number, { host: Served; door: Door }>()
  let made = 0
  return await suiteRan(
    {
      host: { APEX: 'localhost' },
      vocabOf: await speaking(),
      uploads: () => ({
        has: () => Promise.resolve(false),
        get: () => undefined,
      }),
      store: (_space, { branch }) => stores.get(branch!)!.door,
      branches: () => ({
        make: async () => {
          let { config, lent } = await holding(
            { release: from, app, space, person, catalog: file },
            { name, dir: from, config: { db: ':memory:' } },
          )
          let host = await compose(config, ['graph', 'web'], undefined, lent)
          let kernel = kernelDoor(host.graph, manifest)
          let door = doorOf(
            async (req) =>
              await (fromKernel(req) ? kernel(req) : host.handler!(req)),
            name,
            { eid: app.eid, space: space.eid, access },
          )
          stores.set(++made, { host, door })
          return made
        },
        drop: async (branch) => {
          let held = stores.get(branch)
          stores.delete(branch)
          await held?.host.close()
        },
      }),
      // Each store is made with the words of the files under test.
      branchWords: () => Promise.resolve(),
      compile: async (_space, _app, entry) => ({
        code: await bundled(entry, catalog),
      }),
      evaluate: (_space, modules, bridge, signal) =>
        run(modules, { ...bridge, prepare: (work) => work() }, signal),
      ran: (work) => work(),
    },
    space,
    app,
    { person, role: 'owner' },
    {
      paths,
      read,
      words: false,
      ...paths.includes(main) ? { worker: { main, vars: config.vars } } : {},
    },
    suite,
    config.compatibility_flags,
  )
}
