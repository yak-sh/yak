// `yak worker`: one worker a config declares, as a process (@yaks/process
// `workers` starts it, ./hires.ts writes its command). It opens no graph: it
// takes ready runs through its store's door, is rung on a socket of its own,
// and ends once idle.
import { denoListen } from '@yaks/api'
import * as disk from '@yaks/file/io'
import { artifactsAt } from '@yaks/file/blobs'
import { resolvers } from '@yaks/fp'
import type { Config, Host, Options } from '@yaks/host'
import { configured, revealed } from '@yaks/host/config'
import { hired } from '@yaks/host/hired'
import { type StoreTools, storeTools } from '@yaks/host/tool-door'
import { LATE, PATHS } from '@yaks/effects'
import { filled } from '@yaks/effects/work'
import { gone as over, selfEid, store as rows } from '@yaks/process'
import { eagerFetch } from '@yaks/process/eager'
import { socketClient, unreachable } from '@yaks/process/http'
import { answering, rung } from '@yaks/process/rung'
import { type Wind, wind } from '@yaks/process/wind'
import { runner } from '@yaks/tools'
import { dbOf } from './config.ts'
import { GRACE } from './drain.ts'
import { resolveHome } from './machines.ts'
import { reporter, revision } from './report.ts'
import { sandboxCapabilities, sandboxSecrets } from './sandboxes.ts'
import { stacked } from './stack.ts'
import { lookup, vaultOf } from './vault.ts'
import { facet } from './words.ts'
import { workspaceCapabilities } from './workspaces.ts'

// What a session's work needs of the machine and the store's tools, made over
// the worker's own graph. The host is the one being composed, so each reads it
// when used.
let equipped = (
  host: Host,
  config: Config,
  tools: StoreTools,
  report: NonNullable<Host['report']>,
) => {
  let me = selfEid()
  let gone = (holder: string) => over(rows(host.graph), holder, { me })
  Object.assign(host, tools, { me, gone })
  host.workspaces = workspaceCapabilities(host, config)
  host.sandboxes = sandboxCapabilities(host, config)
  host.resolveHome = resolveHome(host, config)
  host.runner = runner(host.graph, {
    tools: tools.tools,
    owner: me,
    gone,
    ...tools.reply ? { reply: tools.reply } : {},
    report: (error, call, tool) =>
      report(error, {
        actor: call.$actor ?? undefined,
        during: { entity: call.entity.eid, kind: 'call', process: me },
        tags: { tool },
      }),
  })
  host.registry = host.runner.registry
}

type Report = NonNullable<Host['report']>

/** The store behind `door`, and the worker's reports. A store that died took
 * its door with it, and its successor opens another (./hires.ts), so a worker
 * can reach no store again: `stop` ends it, as it ends for a store gone
 * dormant, and the runs it held wait for their claims to lapse. The store's
 * own death is reported by its unit, once, so from then on nothing `told`
 * is reported, whichever part of the worker tells it: leases it could not
 * give back once made one death 313 reports (bug 20dd8801). */
export let attached = (
  door: string,
  stop: AbortController,
  report: Report,
): {
  store: { fetch: typeof fetch; close: () => unknown }
  told: Report
} => {
  let socket = socketClient(door)
  // A parked claim's answer comes over the socket that sends it at once
  // (./hires.ts), so a busy store does not hold it for its next turn.
  let parked = eagerFetch(`${door}.park`)
  let shut = false
  return {
    store: {
      fetch: (async (input, init) => {
        try {
          return input instanceof Request &&
              new URL(input.url).pathname == PATHS.park
            ? await parked(input)
            : await socket.fetch(input, init)
        } catch (error) {
          if (!unreachable(error)) throw error
          shut = true
          stop.abort()
          throw Object.assign(
            new Error(`the store's door at ${door} is gone`, { cause: error }),
            { dormant: true },
          )
        }
      }) as typeof fetch,
      // Every run has been answered by now. A request still open is a tool call
      // its session gave up on as the worker left, and a graceful close would
      // wait for the tool. Cutting it aborts the request at the store too.
      close: () => socket.destroy?.(),
    },
    told: (error, context) => shut ? undefined : report(error, context),
  }
}

/** Run the worker `name` of the config at `path`: rung on `socket`, taking
 * its runs through the store's `door`. One started `beside` others that are
 * full ends once idle, `realtime` or not. */
export let worker = async (
  path: string,
  name: string,
  socket: string,
  door: string,
  { beside = false, ending = wind }: { beside?: boolean; ending?: Wind } = {},
): Promise<void> => {
  let { config } = await stacked(path)
  let version = await revision()
  let report = reporter(config, { via: selfEid() }, version, { worker: name })
  let vault = vaultOf(dbOf(config))
  let secret = lookup(vault)
  let stop = new AbortController()
  // Asked to end, it finishes the runs it holds: the store keeps its door open
  // for their answers. The process exits once this settles, so it covers the
  // socket's removal and the last reports too.
  let gone = resolvers<void>()
  let release = ending.hold({
    drain: () => {
      stop.abort()
      return gone.promise
    },
  })
  let { store, told } = attached(door, stop, report)
  let failed = (error: unknown, handler?: string) =>
    void told(error, { tags: handler ? { handler } : {} })
  try {
    let host: Host | undefined
    let tools = await storeTools(
      (path, init) => store.fetch(`http://store${path}`, init),
      () => host!.vocab,
    )
    let { work, close } = await hired(config, name, facet, {
      host: {
        configuredPlugins: () =>
          configured(config, { secret }).map(
            ([use, options, words, facets]) => ({
              use,
              with: options,
              words,
              facets,
            }),
          ),
        grace: GRACE,
        // Past the declared facets, as the store's own host lends it.
        load: <M>(plugin: string, subpath: string) =>
          facet(plugin, subpath as never) as Promise<M | null>,
        artifacts: artifactsAt(dbOf(config)),
        observed: report.observe,
        report: told,
        secret,
        stopping: stop.signal,
        vault,
      },
      ready: (made) => {
        host = made
        equipped(
          made,
          sandboxSecrets(config, { secret }),
          tools,
          told,
        )
      },
      speaks: config.plugins,
      // Its runs wait on models and child processes, so what bounds it is its
      // thread, as it bounds the store's own pool.
      max: Infinity,
      late: LATE,
      options: (_, said) => revealed(said, { secret }) as Options,
      owner: selfEid(),
      version,
      report: (error, { handler }) => failed(error, handler),
    })
    let ring = () => false
    // What it left ready may want another process: its owner looks at once.
    let bell = answering(
      () => ring(),
      () =>
        void filled((path, init) => store.fetch(`http://store${path}`, init))
          .catch((error) => stop.signal.aborted || failed(error)),
    )
    let server = denoListen(
      { path: socket, onListen: () => {} },
      () => new Response(null, { status: bell.answer() }),
    )
    // One a person waits on stays up, with a claim parked at the door.
    let stays = !beside && !!config.workers?.[name].realtime
    let going = rung(
      (hear) =>
        work({ fetch: (r) => store.fetch(r) }, stop.signal, {
          hear,
          full: bell.full,
          parks: stays,
        }),
      { stays, signal: stop.signal },
    )
    ring = going.ring
    try {
      await going.done
    } finally {
      // What its plugins deferred, while the store's door still answers.
      await close().catch((error) => failed(error))
      await server.shutdown()
      await disk.remove(socket).catch((error) => {
        if (!(error instanceof disk.errors.NotFound)) throw error
      })
    }
  } catch (error) {
    failed(error)
    throw error
  } finally {
    try {
      await store.close()
      await report.close()
    } finally {
      release()
      gone.resolve()
    }
  }
}
