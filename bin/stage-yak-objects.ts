// Rehearse the namespace cutover against disposable Workers in the yaks account.
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, stop } from 'esbuild'
import { credentials, script } from '@yaks/cloudflare/deployed'
import {
  type NamespaceBinding,
  rebind,
  transfer,
  type Update,
} from '@yaks/cloudflare/durable-transfer'
import { workers } from '@yaks/cloudflare/staged-worker'
import { WRANGLER } from '@yaks/cloudflare/wrangler'
import { sleep } from '@yaks/fp'
import { mint } from '@yaks/graph'
import { type ObjectHost, objectHosts } from '@yaks/directory/object-hosts'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { parse } from 'smol-toml'
import { options } from '../workers/yak/bundle.ts'

let root = fileURLToPath(new URL('../workers/yak/', import.meta.url))
let toml = await Deno.readTextFile(join(root, 'wrangler.toml'))
let { account } = script(toml, 'staging')
if (!account) throw Error('The staging config has no Cloudflare account')
let config = parse(toml)
let api = workers(account, await credentials(WRANGLER, root))
let subdomain = await api.subdomain()
let classes = Object.keys(objectHosts) as ObjectHost[]
let key = mint()
let source = 'yak-stage-objects-' + key.slice(0, 8)
let targetOf = (kind: ObjectHost) => source + '-' + kind.toLowerCase()
let bindings: NamespaceBinding[] = classes.map((kind) => ({
  type: 'durable_object_namespace',
  class_name: kind,
  name: objectHosts[kind].binding,
}))
let made = new Set<string>()
let scratch = resolve('.scratch')
await Deno.mkdir(scratch, { recursive: true })
let output = await Deno.makeTempDir({ dir: scratch, prefix: 'stage-objects-' })
let keyPath = (kind: ObjectHost, path: string) => '/' + key + '/' + kind + path
let id = mint()
let by = mint()
let storeName = PLATFORM_STORE
let operatorName = mint()
let worker = (version: string, serving: ObjectHost[], entry: string) => `
import * as composed from './${entry}'
${
  serving.map((name) => `
export class ${name} extends composed.${name} {
  async fetch(req) {
    try {
      let r = await super.fetch(req)
      let reply = new Response(r.body, r)
      reply.headers.set('x-staged-version', ${JSON.stringify(version)})
      return reply
    } catch (e) {
      return new Response(String(e) + '\\n' + e.stack, {status: 500})
    }
  }
}
`).join('\n')
}
${
  serving.includes('Builder')
    ? 'export const {ScriptOutbound,ScriptTail,ScriptBrowser} = composed;'
    : ''
}
export default {async fetch(req, env) {
  let url = new URL(req.url)
  let [_, guard, kind, ...parts] = url.pathname.split('/')
  if (guard !== ${
  JSON.stringify(key)
} || !['Store','Builder'].includes(kind)) return new Response(null, {status:404})
  let name = kind === 'Store' ? ${JSON.stringify(storeName)} : ${
  JSON.stringify(operatorName)
}
  let ns = env[kind.toUpperCase()]
  let id = ns.idFromName(name)
  let headers = new Headers(req.headers)
  headers.set('x-yak-kernel', '1')
  headers.set('x-yak-person', ${JSON.stringify(by)})
  headers.set('x-yak-administrative', '1')
  headers.set('x-store', name)
  headers.set('x-yak-kind', 'directory')
  headers.set('x-space-eid', name)
  headers.set('x-yak-access', 'public')
  let routed = new Request('http://stage/' + parts.join('/') + url.search, {method: req.method, headers, body: req.body})
  try {
    let answer = await ns.get(id, {locationHint:'enam'}).fetch(routed)
    let reply = new Response(answer.body, answer)
    reply.headers.set('x-object-id', id.toString())
    return reply
  } catch (error) {
    return new Response(String(error), {status:503})
  }
}}
`
let outputFor = (entry: string) => join(output, basename(entry, '.ts'))
let push = async (
  name: string,
  version: string,
  entry: string,
  serving: ObjectHost[],
  ownership: Record<string, string>,
  strategy: Update,
  migrations?: unknown,
) => {
  let folder = outputFor(entry)
  let module = basename(entry, '.ts') + '.js'
  await api.upload(
    name,
    {
      compatibility_date: config.compatibility_date,
      compatibility_flags: config.compatibility_flags,
      bindings: [
        { name: 'CF_VERSION_METADATA', type: 'version_metadata' },
        ...rebind(bindings, ownership, name),
      ],
      ...migrations ? { migrations } : {},
      code_update_strategy: strategy,
    },
    { file: 'stage.js', code: worker(version, serving, module) },
    folder,
  )
  if (!made.has(name)) {
    made.add(name)
    if (name === source) await api.publish(name)
  }
  console.log('Serving', version, name)
}
let fetchObject = async (kind: ObjectHost, path: string, body?: unknown) => {
  let start = performance.now()
  let r = await fetch(
    'https://' + source + '.' + subdomain + '.workers.dev' +
      keyPath(kind, path),
    {
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20_000),
    },
  )
  return {
    status: r.status,
    id: r.headers.get('x-object-id'),
    version: r.headers.get('x-staged-version'),
    ms: Math.round(performance.now() - start),
    body: await r.text(),
  }
}
let at = async (
  kind: ObjectHost,
  path: string,
  version: string,
  body?: unknown,
) => {
  let last: Awaited<ReturnType<typeof fetchObject>> | undefined
  let deadline = performance.now() + 45_000
  do {
    let result = await fetchObject(kind, path, body)
    last = result
    if (result.version === version) {
      if (result.status !== 200) throw Error(JSON.stringify(result))
      return result
    }
    if (result.status < 500 && result.status !== 404 && !result.version) {
      throw Error(
        JSON.stringify({ ...result, body: result.body.slice(0, 1000) }),
      )
    }
    await sleep(400)
  } while (performance.now() < deadline)
  throw Error(
    'Did not serve ' + version + ' ' + JSON.stringify({
      ...last,
      body: last?.body.slice(0, 1000),
    }),
  )
}
let notes = (
  n: number,
) => [{ entity: { eid: id }, doc: { title: 'fixture ' + n } }]
let route = (kind: ObjectHost, q: string) =>
  kind === 'Store'
    ? ['/query?q=' + encodeURIComponent(q), undefined] as const
    : ['/graph', { q }] as const
let write = async (kind: ObjectHost, version: string, n: number) =>
  kind === 'Store'
    ? await at(kind, '/apply', version, notes(n))
    : await at(kind, '/graph', version, { by, bundles: notes(n) })
let read = async (kind: ObjectHost, version: string, n: number) => {
  let [path, body] = route(kind, '.entity.eid=' + id + '&.doc')
  let result = await at(kind, path, version, body)
  if (!result.body.includes('fixture ' + n)) throw Error(JSON.stringify(result))
  console.log(kind, version, result.status, result.id, result.ms + 'ms')
  return result.id
}
let immediate = { mode: 'immediate' } as const
let updateFor = (kind: ObjectHost): Update => {
  let update = objectHosts[kind].update
  // Let the fixture reach the deadline without holding its Worker open for
  // the full Operator window.
  return update.mode === 'deferred'
    ? { ...update, max_delay: Math.min(update.max_delay, 10) }
    : update
}
let kernel = 'index.ts'
let ownership = Object.fromEntries(classes.map((kind) => [kind, source]))
let failures: unknown[] = []
try {
  for (
    let entry of [
      kernel,
      ...Object.values(objectHosts).map((host) => host.entry),
    ]
  ) {
    let folder = outputFor(entry)
    await Deno.mkdir(folder)
    console.log('Bundling', entry)
    await build({
      ...options(root, {}, {}, entry),
      sourcemap: false,
      metafile: false,
      outdir: folder,
    })
  }
  stop()
  await push(source, 'before', kernel, classes, ownership, immediate, {
    new_tag: 'v1',
    steps: [{ new_sqlite_classes: classes }],
  })
  let ids = new Map<ObjectHost, string | null>()
  let namespaces = (await api.namespaces()).filter((row) =>
    row.script === source
  )
  for (let kind of classes) {
    await write(kind, 'before', 1)
    ids.set(kind, await read(kind, 'before', 1))
    let target = targetOf(kind)
    let row = namespaces.find((row) => row.class === kind)
    if (!row) throw Error('Missing fixture namespace for ' + kind)
    ownership[kind] = target
    let migration = transfer(namespaces, [row.id], target, { next: 'v1' })
    await push(
      target,
      kind + '-split',
      objectHosts[kind].entry,
      [kind],
      ownership,
      immediate,
      migration,
    )
    if (await read(kind, kind + '-split', 1) !== ids.get(kind)) {
      throw Error(kind + ' ID changed on split')
    }
    await write(kind, kind + '-split', 2)
  }

  for (let kind of classes) {
    await push(
      targetOf(kind),
      kind + '-next',
      objectHosts[kind].entry,
      [kind],
      ownership,
      updateFor(kind),
    )
    if (await read(kind, kind + '-next', 2) !== ids.get(kind)) {
      throw Error(kind + ' ID changed on upgrade')
    }
    await write(kind, kind + '-next', 3)
  }
  let returned = transfer(
    await api.namespaces(),
    namespaces.map((row) => row.id),
    source,
    { current: 'v1', next: 'v2' },
  )
  await push(source, 'returned', kernel, classes, {}, immediate, returned)
  for (let kind of classes) {
    if (await read(kind, 'returned', 3) !== ids.get(kind)) {
      throw Error(kind + ' ID changed on return')
    }
    await write(kind, 'returned', 4)
    await read(kind, 'returned', 4)
  }
} catch (error) {
  failures.push(error)
} finally {
  stop()
  let removed = await Promise.allSettled(
    [...made].reverse().map(async (name) => {
      await api.remove(name)
      console.log('Removed', name)
    }),
  )
  await Deno.remove(output, { recursive: true })
  for (let result of removed) {
    if (result.status === 'rejected') failures.push(result.reason)
  }
}
if (failures.length) {
  throw new AggregateError(failures, 'Object rehearsal failed')
}
