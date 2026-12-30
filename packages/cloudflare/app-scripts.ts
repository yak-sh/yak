// Deploy and maintain application scripts in an account's dispatch namespace.
import { sleep } from '@yaks/fp'
import { refuse } from '@yaks/tools/arguments'
import { type Account, answered } from './api.ts'
import { appAccount, type AppAccountRelay } from './app-account.ts'

export type AppAccount = Account & {
  APP_DISPATCH?: AppAccountRelay
  CF_WORKERS_TOKEN?: string
  DISPATCH_NAMESPACE?: string
}

/** Whether the host holds a credential or a private relay for the app account. */
export let hasAppAccount = (env: AppAccount): boolean =>
  !!(env.CF_WORKERS_TOKEN || env.APP_DISPATCH)

// The namespace the account holds (`wrangler dispatch-namespace create
// yak-apps`), named here as well as in wrangler.toml because the upload
// addresses it by name over the API.
export let NAMESPACE: string = 'yak-apps'

export let namespace = (env: Pick<AppAccount, 'DISPATCH_NAMESPACE'>): string =>
  env.DISPATCH_NAMESPACE ?? NAMESPACE

// The script's name in the namespace: the app's handle (directory.ts
// `storeName` — written at birth, which no rename moves), with every character
// a script name may not carry made an underscore. Cloudflare documents a
// script name as alphanumerics and dashes; the separators the handle is built
// out of — the slash between space and app, the dot before the key — are
// neither, so both fold. A slug holds neither of them and neither an
// underscore (@yaks/platform/routes slug) and the key is hex, so the fold is still one
// script per app: `yourname/recipes.1f7c9a` is `yourname_recipes_1f7c9a`,
// and the bare `yourname/recipes` an older app is named by is
// `yourname_recipes` as it always was.
export let scriptName = (store: string): string =>
  store.replaceAll(/[^a-zA-Z0-9-]/g, '_')

export let appAccountCall = (
  env: AppAccount,
  path: string,
  init: RequestInit,
  wait?: (ms: number) => Promise<void>,
): Promise<Response> =>
  appAccount(env, env.CF_WORKERS_TOKEN, env.APP_DISPATCH, path, init, wait)

export let sent = (
  env: AppAccount,
  path: string,
  init: RequestInit,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<Response> =>
  appAccountCall(
    env,
    `/workers/dispatch/namespaces/${namespace(env)}/scripts${path}`,
    init,
    wait,
  )

// ── The modules a script is made of (T-34263) ──────────────────────────────
//
// An app's worker is not always one file: a worker compiled from another
// language is a `.wasm` beside the `.js` that imports it, and an app may
// simply split its server code in two. The upload carries every one of them.

/** One module of the app's script: the name it is imported by — which is the
 * app's own path for the file — and its bytes, typed by its name unless it
 * says (`type`), as a compiled `.ts` is JavaScript. */
export type Module = {
  name: string
  bytes: Uint8Array<ArrayBuffer>
  type?: string
}

// What Cloudflare calls each kind of module, by the extension the app gave
// it (wrangler's own `moduleTypeMimeType`). The type is what decides how
// the runtime treats the part: an ES module is linked, a `.wasm` arrives as a
// `WebAssembly.Module` the worker instantiates
// (https://developers.cloudflare.com/workers/runtime-apis/webassembly/javascript/),
// a `.txt` as a string, and anything else as an ArrayBuffer. A wasm part sent
// as JavaScript is a syntax error at upload, which is what a mislabelled
// module looks like from the agent's side. A script the app wrote in
// TypeScript or JSX goes up compiled under its own name (@yaks/esbuild/link
// `serverUpload`), so it is an ES module too.

/** What Cloudflare calls an ES module. */
export let ESM: string = 'application/javascript+module'

let TYPES: Record<string, string> = {
  js: ESM,
  mjs: ESM,
  ts: ESM,
  mts: ESM,
  cts: ESM,
  tsx: ESM,
  jsx: ESM,
  wasm: 'application/wasm',
  txt: 'text/plain',
}

export let moduleType = (name: string): string =>
  TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream'

/** Each of `modules` whose type its name does not say, such as a JSON file
 * imported as a value, which goes up as an ES module: what the wrapper
 * records (`shim`).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { ESM, typed } from '@yaks/cloudflare/app-scripts'
 * let bytes = new Uint8Array()
 * assertEquals(
 *   typed([
 *     { name: 'worker.ts', bytes, type: ESM },
 *     { name: 'data.json', bytes, type: ESM },
 *     { name: 'lib.wasm', bytes },
 *   ]),
 *   { 'data.json': ESM },
 * )
 * ```
 */
export let typed = (modules: Module[]): Record<string, string> =>
  Object.fromEntries(
    modules.flatMap((m) =>
      m.type && m.type != moduleType(m.name) ? [[m.name, m.type]] : []
    ),
  )

/** Script state used to prepare an upload that owns Durable Objects. */
export type ScriptDetails = {
  migration_tag?: string
  named_handlers?: { name: string }[]
}

export let details = async (
  env: AppAccount,
  store: string,
): Promise<ScriptDetails | undefined> => {
  let r = await sent(env, `/${scriptName(store)}`, { method: 'GET' })
  if (r.status == 404) {
    await r.body?.cancel()
    return
  }
  return (await answered(r) as { script?: ScriptDetails })?.script
}

/** Send the entry module and application modules as a multipart script upload.
 * The caller prepares metadata after the current script state is read. */
export let uploadScript = async <T>(
  env: AppAccount,
  store: string,
  modules: Module[],
  wrapper: string,
  prepare: (typedModules: Record<string, string>) => Promise<{
    metadata: unknown
    entry: string
    result: T
  }>,
): Promise<{ worker: string; result: T }> => {
  let names = new Set(['metadata', wrapper])
  for (let { name } of modules) {
    if (names.has(name)) {
      throw refuse(
        'arguments',
        `refused module ${name}: the upload needs distinct module names`,
      )
    }
    names.add(name)
  }
  let { metadata, entry, result } = await prepare(typed(modules))
  let body = new FormData()
  body.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], {
      type: 'application/json',
    }),
  )
  let part = (
    name: string,
    bytes: string | Uint8Array<ArrayBuffer>,
    type: string,
  ) => body.append(name, new Blob([bytes], { type }), name)
  part(wrapper, entry, ESM)
  for (let m of modules) part(m.name, m.bytes, m.type ?? moduleType(m.name))
  let worker = named(
    await answered(
      await sent(env, `/${scriptName(store)}`, { method: 'PUT', body }),
    ).catch((e) => {
      throw unloaded(modules, e)
    }),
  )
  return { worker, result }
}

// Cloudflare refuses a script that fails as it loads (a syntax error, an
// import of a file the app never wrote, a throw at startup), naming each
// module the failure passed through, by line and column, or by line alone
// where the source ended. When every one is the app's own, the app's code is
// the agent's to fix, so the deploy is refused as the app's error, `app`,
// never as the caller's arguments or our outage; a failure in the wrapper, or
// one naming no module, is ours.
let PLACE = /([\w./@-]+):\d+(?::\d+)?|imported from "([^"]+)"/g

// A module lacking an export another asked for is the one at fault, not the
// place that asked: an app's main module with no default export fails at the
// wrapper's `import app`, and is the app's to fix.
let LACKS =
  /requested module '([^']+)' does not provide an export named '[^']*'(?:\s+at ([\w./@-]+):\d+:\d+)?/

let places = (said: string) => {
  let lacks = said.match(LACKS)
  return lacks
    ? [new URL(lacks[1], `file:///${lacks[2] ?? ''}`).pathname.slice(1)]
    : [...said.matchAll(PLACE)].map((m) => m[1] ?? m[2])
}

let unloaded = (modules: Module[], e: unknown) => {
  let said = e instanceof Error ? e.message.replace(/^cloudflare: /, '') : ''
  let at = places(said)
  let theirs = (name: string) => modules.some((m) => m.name == name)
  return at.length && at.every(theirs)
    ? refuse(
      'app',
      `the app's own code failed to load: ${
        said.replace(/\s+/g, ' ').trim()
      }. Fix that file before retrying the upload.`,
    )
    : e
}

// The release id out of whatever the API answered, and '' when it named none.
let named = (result: unknown) => {
  let r = (result ?? {}) as Record<string, unknown>
  for (let k of ['version_id', 'deployment_id', 'etag']) {
    if (typeof r[k] == 'string' && r[k]) return r[k]
  }
  return ''
}

/** The names of the namespace's scripts that wear `tag`. */
export let scriptsTagged = async (
  env: AppAccount,
  tag: string,
): Promise<string[]> => {
  let found = await answered(
    await sent(env, `?tags=${encodeURIComponent(tag)}:yes`, {}),
  ) as { id: string }[] | null
  return (found ?? []).map(({ id }) => id)
}

// The app's worker gone, when its worker.js is (or when the app is). A
// script that was never there is not a failure to delete.
export let drop = async (
  env: AppAccount,
  store: string,
  forever = false,
): Promise<void> => {
  // Cloudflare otherwise refuses scripts owning Durable Objects. Only app
  // erasure may remove that storage; removing worker.js must not destroy it.
  let r = await sent(
    env,
    `/${scriptName(store)}${forever ? '?force=true' : ''}`,
    {
      method: 'DELETE',
    },
  )
  if (r.status == 404) {
    await r.body?.cancel()
    return
  }
  await answered(r)
}

// ── What the app's code reads as env.NAME (T-33446) ────────────────────────
//
// Each connection an app uses is a binding on its script, by the name its
// `uses` link gives (connections.ts `rebind`): the connection's sentinel, or
// the key itself for a direct link. They are `secret_text` bindings so that a
// direct key can never be read back, and so that a deploy carries them across:
// a later upload replaces the binding list whole, and `keep_bindings:
// ['secret_text']` in `upload` above is what keeps them
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/bindings/).
// A release's upload is born with them (deploy_worker.ts), and nothing but
// `rebind` writes one after. Cloudflare's own list answers names and
// types without values
// (https://developers.cloudflare.com/api/resources/workers_for_platforms/subresources/dispatch/subresources/namespaces/subresources/scripts/subresources/secrets/methods/list/).

export let setSecret = (
  env: AppAccount,
  store: string,
  name: string,
  value: string,
): Promise<unknown> =>
  sent(env, `/${scriptName(store)}/secrets`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, text: value, type: 'secret_text' }),
  }).then(answered)

// The names, and only the names: whatever the API hands back, this reads the
// name off each row and drops the rest, so no value can leave here even if a
// later API decides to echo one. Null is no script: an app with no worker has
// nowhere to bind anything.
export let secrets = async (
  env: AppAccount,
  store: string,
): Promise<string[] | null> => {
  let r = await sent(env, `/${scriptName(store)}/secrets`, {})
  if (r.status == 404) {
    await r.body?.cancel()
    return null
  }
  let got = await answered(r) as { name?: unknown }[] | null
  return (got ?? []).map((s) => String(s.name ?? '')).filter(Boolean)
}

export let dropSecret = (
  env: AppAccount,
  store: string,
  name: string,
): Promise<unknown> =>
  sent(env, `/${scriptName(store)}/secrets/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  }).then(answered)
