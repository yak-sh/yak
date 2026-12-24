// The app worker forwards its own requests to one app-owned object. Its
// public routes and its yaks.app commands use the same host and alarm.
import { handler } from '@yaks/api/routes'
import type { Handler, Route } from '@yaks/api'
import * as kernel from '@yaks/kernel/vocab'
import * as hooks from '@yaks/kernel/graph'
import * as kernelTools from '@yaks/kernel/tools'
import * as provenance from '@yaks/provenance/vocab'
import * as provenanceGraph from '@yaks/provenance/graph'
import * as tools from '@yaks/tools/vocab'
import * as effects from '@yaks/effects/vocab'
import * as effectTools from '@yaks/effects/tools'
import type { Config, Facets, Host, Load, Options } from '@yaks/host'
import { holding, revealed, used } from '@yaks/host/config'
import { type Floor, mayCall } from '@yaks/tools/access'
import { CallError, refused } from '@yaks/tools/errors'
import { toolRoutes } from '@yaks/tools/routes'
import type { Blobs } from '@yaks/blob'
import { composed, type Composing } from './compose.ts'
import { type Namespace, stubOf } from './door.ts'
import { Durable, type Spec, type State } from './object.ts'

/** The same worker-backed commands the app publishes in its vocabulary. */
export type Commands = Record<string, { worker: string; floor?: Floor }>

/** Capabilities supplied by one server's bindings. */
export type Serving<Env, Data> = {
  options?: (name: string, defaults: Options, env: Env) => Options
  artifacts?: (env: Env) => Blobs
  commands?: Commands
  /** At each open, before serving traffic or running the alarm. */
  start?: (host: Host, env: Env) => void | Promise<void>
  /** Import the worker's initial data once. A partial import may be retried. */
  seed?: (host: Host, data: Data, env: Env) => void | Promise<void>
  work?: Composing['work']
  report?: Spec['report']
}

// The kernel sets the caller headers on the way to the worker. Apply the
// same floor on direct requests to the worker path as on an MCP invocation.
let commands = (definitions: Commands) => (host: Host): Route[] =>
  Object.entries(definitions).map(([tool, { worker: path, floor }]) => {
    let [route] = toolRoutes([{
      path,
      method: 'POST',
      body: 'json',
      tool,
      error: 'detail',
    }])(host)
    return {
      ...route,
      handle: (request) => {
        let person = request.headers.get('x-yak-person')
        let role = request.headers.get('x-yak-role')
        return mayCall(floor, person, role)
          ? route.handle(request)
          : refused(new CallError('access', 'Not allowed to call ' + tool))
      },
    }
  })

// The worker is the only holder of the app's scoped file and store doors.
// It sends that initial snapshot separately from the visitor's request.
// This header is private to the binding and stripped at the public mount.
let SEED = 'x-yak-server-seed'
let KEPT = '@yaks/durable-object:seed'
let seeded = (
  object: Durable,
  serve: Handler,
  seed: (data: unknown) => Promise<void>,
): Handler => {
  let { kv } = object.ctx.storage
  if (!kv) throw new Error('server seed requires SQLite object storage')
  let ready = !!kv.get(KEPT)
  let loading: Promise<void> | undefined
  return async (request) => {
    if (request.headers.has(SEED)) {
      if (!ready && request.method == 'POST') {
        loading ??= request.json().then(seed).then(() => {
          kv.put(KEPT, true)
          ready = true
        }).finally(() => loading = undefined)
        await loading
      }
      return new Response(null, { status: ready ? 204 : 428 })
    }
    if (!ready) throw new Error('mount needs a seed for this server')
    return serve(request)
  }
}

/** A worker export for the SQLite-backed Durable Object named by the app's
 * wrangler.json. Import the application's facets in the worker and pass
 * them by plugin name. The platform hosts MCP and the HTTP listener, so the
 * server exposes only its configured routes and commands. */
export let server = <
  Env extends object = Record<string, unknown>,
  Data = unknown,
>(
  config: Config,
  plugins: Record<string, Partial<Facets>>,
  options: Serving<Env, Data> = {},
): new (ctx: State, env: Env) => Durable => {
  let modules: Record<string, Partial<Facets>> = {
    '@yaks/kernel': { vocab: kernel, graph: hooks, tools: kernelTools },
    '@yaks/provenance': { vocab: provenance, graph: provenanceGraph },
    '@yaks/tools': { vocab: tools },
    '@yaks/effects': { vocab: effects, tools: effectTools },
    '@yaks/api': {
      routes: {
        handler: (host) => handler(host, { doors: false }),
        arrived: () => ({ headers }) => {
          let by = headers.get('x-yak-person'), via = headers.get('x-yak-via')
          return by ? { by, ...via ? { via } : {} } : undefined
        },
      },
    },
    '@yaks/mcp': { routes: { routes: commands(options.commands ?? {}) } },
    ...plugins,
  }
  for (let plugin of config.plugins ?? []) {
    if (!Object.hasOwn(modules, used(plugin))) {
      throw new Error('Missing worker facets for ' + used(plugin))
    }
  }
  let load: Load = (plugin, name) =>
    Promise.resolve(modules[plugin][name] ?? null)
  return class extends Durable {
    constructor(ctx: State, env: Env) {
      super(
        ctx,
        composed(config, load, {
          roles: ['graph', 'effects', 'web'],
          report: options.report,
          work: options.work,
          artifacts: options.artifacts?.(env),
          options: (plugin, defaults) => {
            let bound = revealed(defaults, holding(env)) as Options
            return options.options?.(plugin, bound, env) ?? bound
          },
          door: async (host, object) => {
            let { handler } = host
            if (!handler) throw new Error('A server needs the @yaks/api plugin')
            await options.start?.(host, env)
            let seed = options.seed
            return {
              serve: seed
                ? seeded(
                  object,
                  handler,
                  async (data) => await seed(host, data as Data, env),
                )
                : handler,
            }
          },
        }),
      )
    }
  }
}

export type { Namespace } from './door.ts'

let ready = new WeakSet<Namespace>()

/** Pass a yaks.app worker request through to the app's server at the root
 * of this installation. Only the first use of a fresh server reads seed data. */
export let mount = async (
  namespace: Namespace,
  request: Request,
  options: { seed?: () => Promise<unknown> } = {},
): Promise<Response> => {
  let object = stubOf(namespace, 'server')
  if (options.seed && !ready.has(namespace)) {
    let load = (data?: string) =>
      object.fetch(
        new Request('https://server/', {
          method: data == null ? 'GET' : 'POST',
          headers: { [SEED]: '1' },
          body: data,
        }),
      )
    let response = await load()
    if (response.status == 428) {
      response = await load(JSON.stringify(await options.seed()))
    }
    if (!response.ok) return response
    ready.add(namespace)
  }
  let url = new URL(request.url)
  let app = request.headers.get('x-yak-app')
  let root = request.headers.get('x-yak-mount') ?? (app ? '/' + app + '/' : '/')
  if (url.pathname.startsWith(root)) {
    url.pathname = '/' + url.pathname.slice(root.length)
  }
  let forwarded = new Request(url, request)
  forwarded.headers.delete(SEED)
  return await object.fetch(forwarded)
}
