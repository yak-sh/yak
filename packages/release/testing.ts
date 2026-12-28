// An app's child stack in this process, over a graph in memory: composed from
// what `release.json` says (./app-stack.ts), as `yak serve` composes the child
// a parent starts, with no socket and no parent.
import { compose, facet, type Role, type Served } from '@yaks/cli/host'
import * as disk from '@yaks/file/io'
import { mint } from '@yaks/graph/identity'
import type { Load } from '@yaks/host'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Serving } from '@yaks/platform/file-rules'
import { staged } from './release-files.ts'
import { SHIM } from './app-worker-shim.ts'
import { PLACED, type Placed, type Running, stack } from './app-stack.ts'

/** The app every child here holds, and the owner its parent vouches. */
export let APP: string = mint()
export let SPACE: string = mint()
export let OWNER: string = mint()

/** The release at `dir` as a child stack called `local/<slug>`. */
export let child = async (
  dir: string,
  roles: readonly Role[],
  more: Partial<Placed> = {},
  load: Load = facet,
  running?: Running,
): Promise<Served> => {
  let kept = await Deno.makeTempDir()
  let slug = disk.basename(dir)
  await disk.writeTextFile(
    disk.join(kept, PLACED),
    JSON.stringify({
      release: dir,
      app: { eid: APP, slug },
      space: { eid: SPACE, slug: 'local' },
      person: OWNER,
      ...more,
    }),
  )
  let { config, lent } = await stack(
    { name: `local/${slug}`, dir: kept, config: { db: ':memory:' } },
    running,
  )
  let host = await compose(config, roles, load, lent)
  let close = host.close
  host.close = async (code) => {
    await close(code)
    await Deno.remove(kept, { recursive: true })
  }
  return host
}

/** The server source a release needs to build a worker at all: a page asks the
 * dispatch namespace only for a release that built one. {@link appWorker} runs
 * the source it was given in its place. */
export let serverSource = {
  path: 'worker.js',
  content:
    'export default { fetch: () => new Response(null, { status: 404 }) }',
}

/** A dispatch namespace whose every app runs the module at `source` through the
 * shipped shim. What the app asks of its own doors goes to `ask`. */
export let appWorker = async (
  source: URL,
  ask: (host: string, path: string, init: RequestInit) => Promise<Response>,
) => {
  let entry = SHIM.replaceAll('"./worker.js"', JSON.stringify(source.href))
  let { default: worker } = await import(
    'data:text/javascript,' + encodeURIComponent(entry)
  )
  return {
    get: () => ({
      // A binding answers with a promise, whatever the worker returns.
      fetch: async (req: Request): Promise<Response> =>
        await worker.fetch(req, {}, {}, (asked: Request) => {
          let url = new URL(asked.url)
          return ask(url.hostname, url.pathname + url.search, {
            method: asked.method,
            headers: Object.fromEntries(asked.headers),
            body: asked.body,
          })
        }),
    }),
  }
}

/** A release's published file bytes and index, at the source a reader selects. */
export let releaseFiles = async (
  env: { BLOBS: Parameters<typeof r2RawObjects>[0] },
  source: string,
  files: Record<string, string>,
  config?: Serving,
) => {
  let release = staged(r2RawObjects(env.BLOBS), {}, source)
  let encoding = new TextEncoder()
  for (let [path, text] of Object.entries(files)) {
    await release.files.put(`${source}/${path}`, encoding.encode(text))
  }
  return release.finish(config)
}
