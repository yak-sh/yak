// The runtime's HTMLRewriter, for a run the test runner did not preload it in.
import './html-rewriter.ts'
import { memoryBucket } from '@yaks/blob/memory'
import { type Clock, system } from '@yaks/fp'
import { ram } from '@yaks/ram'
import { group } from '@yaks/tracker'
import {
  options as trackerOptions,
  store as trackerStore,
  vocab as trackerVocab,
} from '../../packages/tracker/hosted/core.ts'
import { door as trackerDoor } from '../../packages/tracker/hosted/door.ts'
import { appReports } from '@yaks/tracker/intake'
import { batch as trackerBatch } from '../../packages/tracker/hosted/queue.ts'
import { scopeOf } from '../../packages/tracker/hosted/worker.ts'
import type { Env, Vars } from './env.ts'
import { Wire as Wired } from './stream.ts'
import { durable as raw } from '../../packages/durable-object/testing.ts'
import { assets, kv } from '../../packages/workerd/testing.ts'
import { readAsset } from './site-assets-probe.ts'
import { catalogue } from '../../packages/workers-ai/testing.ts'

/** How many gallery cards a page draws (@yaks/gallery/gallery-page `card`), whatever other
 * classes a card wears beside its own. */
export let cards = (html: string) =>
  html.match(/class="[^"]*\bMake_Card\b[^"]*"/g)?.length ?? 0

/** A test kernel's clock until a test hands it one: the runtime's time and
 * timers, and a retry's pause (@yaks/fp `pause`) passed at once, since the
 * fakes a kernel's retries ask fail the same way however long they wait. */
export let kernelTime: Clock = { ...system, pause: () => Promise.resolve() }

/** Worker bindings independent of Store and Builder hosts. Namespaces are
 * supplied by the scenario that owns their behavior. */
export let bindings = (secret: string, vars: Vars = {}) => {
  // A person's stream (stream.ts), one object per person, made on demand and
  // kept like a store: what a session was told, and the roster it holds.
  let wires = new Map<
    string,
    { wire: Wired; storage: ReturnType<typeof raw> }
  >()
  let wire = (name: string): Wired => {
    let held = wires.get(name)
    if (!held) {
      let storage = raw()
      let ctx = {
        id: { name },
        storage,
        acceptWebSocket() {},
        getWebSockets: () => [],
      }
      wires.set(name, held = { wire: new Wired(ctx, env), storage })
    }
    return held.wire
  }
  let trackers = new Map<string, ReturnType<typeof trackerStore>>()
  let tracker = (scope: string) => {
    let held = trackers.get(scope)
    if (!held) {
      trackers.set(
        scope,
        held = trackerStore(ram(trackerVocab, trackerOptions), {
          sink: () => {},
        }),
      )
    }
    return held
  }
  let files = memoryBucket(Date.now)
  let oauth = kv()
  let assetFiles = assets(readAsset)
  let env = {
    SESSION_SECRET: secret,
    TRACKER_SECRET: secret,
    TRACKER: {
      fetch: (request: Request) => {
        let scope = scopeOf(new URL(request.url))
        if (!scope) {
          return Promise.resolve(
            Response.json({ error: 'tracker scope required' }, {
              status: 400,
            }),
          )
        }
        return trackerDoor(tracker(scope), scope, secret)(request)
      },
    },
    ERRORS: {
      send: async (rows: import('@yaks/graph').Bundle[]) => {
        let { scope } = trackerBatch(rows)
        let target = tracker(scope)
        await target.ingest(rows)
        let reports = appReports(rows)
        if (reports.length) {
          let { repairs } = await import('./unseen.ts')
          await repairs(env, scope, reports)
        }
        for (let row of rows.filter((row) => row.error)) {
          await group(
            target.graph,
            row.entity.eid,
          )
        }
      },
    },
    BLOBS: files.bucket,
    // The grants ledger (@yaks/identity/grants): what a CLI token and the build
    // sandbox's own sign-in are written down in.
    OAUTH_KV: oauth,
    ASSETS: {
      fetch: async (req: Request) => {
        if (req.method == 'POST') {
          let { operatorRender } = await import(
            '@yaks/operator/operator-render'
          )
          let drawn = operatorRender(req)
          if (drawn) return drawn
        }
        return assetFiles.fetch(req)
      },
    },
    WIRE: {
      idFromName: (n: string) => n,
      get: (n: unknown) => ({
        fetch: (r: Request) => Promise.resolve(wire(String(n)).fetch(r)),
      }),
    },
    // The object holding a person's page graph sockets, as the runtime
    // answers it: a fetch of the object's own handler over this env.
    PAGE_GRAPH: {
      idFromName: (n: string) => n,
      get: () => ({
        fetch: async (r: Request) =>
          (await import('./reach-door.ts')).pageGraph(env).fetch(r),
      }),
    },
    // Cloudflare's model catalogue, which a test never reaches.
    MODEL_FETCH: catalogue(),
    CLOCK: kernelTime,
    ...vars,
  } as unknown as Env
  // These bindings finish their work inside each request; no background
  // work remains for their holder to drain. Store hosts add their own drain.
  let settled = () => Promise.resolve()
  let close = () => {
    for (let { wire, storage } of wires.values()) {
      wire.log.close()
      storage[Symbol.dispose]()
    }
    wires.clear()
    trackers.clear()
    oauth.held.clear()
    files.held.clear()
    files.at.clear()
    files.gets.length = 0
  }
  return {
    env,
    files,
    settled,
    [Symbol.dispose]: close,
    [Symbol.asyncDispose]: () => Promise.try(close),
  }
}
