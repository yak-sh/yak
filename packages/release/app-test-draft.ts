// What an app's test does with the app beyond its rows, on its file's
// branch: made-up people holding the app's roles, the doors its worker reaches
// as each of them, and a made-up letter its immediate builders answer. The
// worker itself runs in the test's isolate (app-tests.ts `testProgram`), which
// has no network, so all it reaches is here. A branch runs no effects, so
// nothing is sent, and uploaded bytes are held in memory and end with the run.
import { type Accepts, type Blobs, memoryBlobs, mimeOf } from '@yaks/blob'
import { routes } from '@yaks/blob/routes'
import { filed } from '@yaks/blob/upload'
import { finishUpload, uploads } from '@yaks/blob/uploads'
import { routed } from '@yaks/api/routed'
import { reconcile } from '@yaks/builders'
import { answering } from '@yaks/builders/effects'
import { workerReply } from '@yaks/connector/app-command'
import type { Door } from '@yaks/durable-object/door'
import { fromBase64, toBase64 } from '@yaks/fp'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { deposit } from '@yaks/mail/arrivals'
import { Denied, type Level, newAbility } from '@yaks/member'
import { appReads, appStanding, uploadFloor } from '@yaks/member/app-authority'
import { knownRoles, roleDefinition } from '@yaks/member/app-roles'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { appUrl, type Host } from '@yaks/platform/host'
import { GRANT } from '@yaks/platform/routes'
import { line } from '@yaks/query'
import {
  type StoreApiEnv,
  type StoreApiHost,
  storeApis,
} from '@yaks/serving/store-api'
import { enveloped } from '@yaks/serving/app-uploads'
import { ACROSS, branchCosts } from '@yaks/store/door'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { graphOver } from '@yaks/store/store-graph'
import { refuse } from '@yaks/tools/arguments'
import { commands, invoke, type Tools } from '@yaks/tools/declared'
import { toolEid, toolRow } from '@yaks/tools/result'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import { clock } from '@yaks/workerd/timing'
import { introduce } from './app-worker-run.ts'
import { SELF } from './app-worker-shim.ts'

/** The app under test, as one test file's branch holds it. */
export type Trying = {
  space: Space
  app: App
  /** the branch's door */
  store: Door
  host: Host
  /** the app's words as declared, and composed with the platform's */
  manifest: VocabDoc
  vocab: Vocab
  /** the app's commands, by name */
  tools: Tools
  /** one of the app's files */
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>
  /** the bytes the live app's uploads name, read and never written */
  live: Pick<Blobs, 'has' | 'get'>
  /** the address its letters arrive at */
  address: string
}

/** A command a builder asked for, for the isolate to put to the worker. */
export type Asked = {
  call: string
  url: string
  headers: Record<string, string>
  body: string
}

/** One builder's answer to what arrived: the rows it made, or why it failed. */
export type Ran = {
  builder: string
  command: string
  outputs: string[]
  failed?: string
}

type Args = Record<string, unknown>
type Attached = { name?: string; type?: string; body: string }

let APP = 'app'
let DOORS = ['/query', '/apply', '/who', '/me', '/vocab', '/vocab.json']
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** A door that counts what its calls cost, and keeps them on this store: a
 * write naming another app's word is not carried to that app. */
export let counting = (store: Door): Door & {
  spent: () => { statements: number; rows: number }
} => {
  let spent = { statements: 0, rows: 0 }
  let count = (res: Response) => {
    let cost = branchCosts(res)
    spent.statements += cost.statements
    spent.rows += cost.rows
  }
  let here = ({ [ACROSS]: _, ...headers }: Record<string, string> = {}) =>
    headers
  return Object.assign(
    async (...[path, init, headers, o]: Parameters<Door>) => {
      let res = await store(path, init, here(headers), o)
      count(res)
      return res
    },
    {
      consume: <T>(
        path: string,
        read: (res: Response) => T | Promise<T>,
        init?: RequestInit | Request,
        headers?: Record<string, string>,
        o?: Parameters<Door>[3],
      ) =>
        store.consume(
          path,
          (res) => {
            count(res)
            return read(res)
          },
          init,
          here(headers),
          o,
        ),
      spent: () => ({ ...spent }),
    },
  )
}

// The upload door of the app over bytes held for the run.
let blobDoor = (blobs: Blobs, accepts?: Accepts) =>
async (
  req: Request,
  app: App,
  store: Door,
  path: string,
  as: {
    reader: Record<string, string>
    writer: () => Promise<Record<string, string>>
    owner?: string | null
  },
): Promise<Response> => {
  let { pathname } = new URL(req.url)
  let writing = req.method == 'POST' || req.method == 'PUT'
  let reader = metaOf(store, as.reader)
  let read = (q: unknown) => reader.query(q as never)
  let doors = routes(
    {
      artifacts: blobs,
      graph: {
        read,
        apply: async (rows: Bundle[], o: { check?: boolean }) =>
          o.check ? rows : await metaOf(store, writing ? await as.writer() : {})
            .apply(rows, KERNEL),
      },
    } as Parameters<typeof routes>[0],
    {
      at: `${pathname.slice(0, pathname.length - path.length)}/blob/`,
      scope: app.eid,
      naming: uploads,
      accepts: writing ? accepts : undefined,
      finish: finishUpload(read as never, as.owner ?? null),
    },
  )
  let door = doors.find((r) => routed(r, req.method, pathname))
  return door
    ? await enveloped(await door.handle(req))
    : Response.json({ error: { code: 'no_such_file' } }, { status: 404 })
}

// The app's own store API, answered from the branch alone. Nobody made up is
// in the directory, so nothing there is asked of them.
type Tested = StoreApiEnv & { TESTED: Door }
let apiOf = (blobs: Blobs, manifest: VocabDoc) => {
  let nothing = () => Promise.resolve(undefined)
  let need = uploadFloor(manifest)
  let door = blobDoor(blobs, manifest.blob as Accepts | undefined)
  let lent: StoreApiHost<Tested> = {
    store: (env) => env.TESTED,
    named: () => Promise.resolve({}),
    noted: nothing,
    serving: () => Promise.resolve(null),
    belowFloor: (_env, _space, app, who) =>
      Promise.resolve(
        need && !stands(who.role, need)
          ? new Denied(who.person, app.eid, need, 'write', 'attachment')
          : undefined,
      ),
    blobDoor: (req, _env, _space, app, store, path, as) =>
      door(req, app, store, path, as),
    queryFriends: nothing,
    inviteFriend: nothing,
    full: () => Promise.resolve(''),
    pageSpeaks: () => Promise.resolve({}),
    lineAnswer: () => Promise.resolve(null),
    joinable: () => Promise.resolve(null),
    join: nothing,
    formUpload: () => Promise.resolve(null),
    repairStatus: () => Promise.resolve(new Map()),
  }
  return storeApis<Tested>(lent).storeApi
}

let LEVELS = ['viewer', 'editor', 'owner']
let stands = (role: string | null, need: string) =>
  LEVELS.includes(need)
    ? LEVELS.indexOf(role ?? '') >= LEVELS.indexOf(need)
    : role != null

let NOBODY = {
  invite: () => Promise.resolve(null),
  nameAt: () => Promise.resolve(null),
} as unknown as Directory

let said = async (res: Response) => ({
  status: res.status,
  headers: [...res.headers],
  body: toBase64(new Uint8Array(await res.arrayBuffer())),
})

/** The calls a test's isolate makes of its app, by name. */
export let trying = (
  { space, app, store, host, manifest, vocab, tools, read, live, address }:
    Trying,
): Record<string, (args: Args) => Promise<unknown>> => {
  let root = new URL(appUrl(space, app, host))
  let held = memoryBlobs()
  let blobs: Blobs = {
    put: held.put,
    has: async (sha) => await held.has(sha) || await live.has(sha),
    get: async (sha) => await held.get(sha) ?? await live.get(sha),
  }
  let api = apiOf(blobs, manifest)
  let kernel = metaOf(store, KERNEL)
  let graph = graphOver(kernel)
  let own = { person: app.eid, role: 'editor' as const, via: app.eid }
  let people = new Map<string, Who>([[APP, own]])

  // What the worker is told of who is asking, as the platform tells it. The
  // grant is this run's name for them, which only these doors know.
  let told = (
    id: string,
    by: { call?: string; at?: string; source?: string } = {},
  ) => {
    let headers = new Headers()
    introduce(headers, app, people.get(id)!, root.pathname, by)
    headers.set(GRANT, id)
    headers.set(SELF, APP)
    return Object.fromEntries(headers)
  }

  // A person, and whether the app's access lets them in at all: the platform
  // turns anyone else away before the app's worker is asked.
  let introduced = (id: string) => {
    let who = people.get(id)!
    return {
      eid: who.person,
      headers: told(id),
      root: root.href,
      reads: appReads(app.access, who),
    }
  }

  let definitions = () =>
    kernel.query('.app_role|.app_ability&*', { trusted: true })

  let person = async (args: Args) => {
    let id = mint(), via = mint()
    if (args.stranger) {
      people.set(id, { person: null, role: null, via, browsers: [via] })
      return introduced(id)
    }
    let names = (args.roles ?? (args.role ? [args.role] : [])) as string[]
    let rows = await definitions()
    let unknown = knownRoles(rows, names)
    if (unknown.length) {
      throw refuse(
        'arguments',
        `This app has no role named ${unknown.join(', ')}. Define it for ` +
          'this test with role(name, { level, abilities })',
      )
    }
    let eid = mint()
    people.set(id, {
      person: eid,
      title: typeof args.name == 'string' ? args.name : null,
      via,
      browsers: [],
      ...appStanding(names.includes('owner') ? 'owner' : null, names, rows),
    })
    return introduced(id)
  }

  let role = async (args: Args) => {
    let name = String(args.name)
    let abilities = (args.abilities ?? []) as {
      act: 'read' | 'write'
      query?: string
    }[]
    for (let { query } of abilities) {
      if (query != null) newAbility(vocab, query)
    }
    await kernel.apply(
      roleDefinition(
        await definitions(),
        name,
        (args.level ?? 'viewer') as Level,
        String(args.title ?? name),
        String(args.body ?? ''),
        abilities,
      ),
      KERNEL,
    )
    return {}
  }

  let file = async (path: string) => {
    let bytes = await read(decodeURIComponent(path) || 'index.html')
    return bytes
      ? new Response(bytes, {
        headers: { 'content-type': mimeOf(path || 'index.html') },
      })
      : new Response('Not found', { status: 404 })
  }

  let fetched = async (args: Args) => {
    let who = people.get(String(args.as))
    if (!who) throw refuse('access', 'Nobody in this test holds that grant')
    let url = new URL(String(args.url))
    if (url.origin != root.origin || !url.pathname.startsWith(root.pathname)) {
      throw refuse('access', `A test reaches only its own app, not ${url.href}`)
    }
    let path = url.pathname.slice(root.pathname.length)
    if (!path.startsWith('api/')) return await said(await file(path))
    let door = path.slice(3)
    if (!DOORS.includes(door) && !/^\/blob(\/|$)/.test(door)) {
      return await said(Response.json({
        error: {
          code: 'untested',
          message: `./api${door} runs in no app test`,
        },
      }, { status: 501 }))
    }
    let headers = new Headers(args.headers as [string, string][])
    headers.delete(GRANT)
    let req = new Request(url, {
      method: String(args.method ?? 'GET'),
      headers,
      ...args.body ? { body: fromBase64(String(args.body)) } : {},
    })
    let env = { ...host, TESTED: store } as unknown as
      & StoreApiEnv
      & { TESTED: Door }
    let response = await api(
      req,
      env,
      NOBODY,
      space,
      app,
      door,
      who,
      clock(),
      root.pathname,
    )
    // An owner should clear the app-level read check. Keep the harness's
    // view of the request in the trace without keeping the query or identity.
    if (door == '/query' && who.role == 'owner' && response.status == 403) {
      let body = await response.clone().json().catch(() => null) as
        | { error?: { name?: string } }
        | null
      console.warn(
        'yak app test owner query refused',
        JSON.stringify({
          branch: app.branch,
          version: app.version,
          access: app.access,
          namedRoles: !!who.roles,
          storeDenied: body?.error?.name == 'Denied',
        }),
      )
    }
    return await said(response)
  }

  // The builders what arrived wakes, each asking for its command: the calls
  // the worker owes, and the builders no test runs. A builder that has run
  // before is woken by the write itself, so its call is among `rows`; one
  // that never has is reconciled here.
  let named = new Map(Object.keys(tools).map((name) => [toolEid(name), name]))
  let woken = async (rows: Bundle[], eids = rows.map((b) => b.entity.eid)) => {
    let asks: Asked[] = [], skipped: Ran[] = []
    let owed = rows.filter((b) => b.call)
    let builders = await kernel.query('.builder.immediate=true&*', {
      trusted: true,
    })
    for (let builder of builders) {
      if (builder.staged) continue
      let { writes } = await reconcile(
        graph.tx as never,
        builder,
        { vocab, only: eids },
        undefined,
        false,
      )
      if (!writes.length) continue
      await graph.apply(writes)
      owed.push(...writes.filter((b) => b.call))
    }
    for (let eid of new Set(owed.map((b) => b.entity.eid))) {
      let [row] = await graph.get([eid])
      let call = comp(row, 'call')
      let to = String(call?.to), name = named.get(to)
      // A model, or a command its store runs, is no worker's to answer.
      let act = name && tools[name].worker != null
        ? await invoke<{ path: string; args: Args } | null>(
          tools[name],
          argsOf(row),
          {
            worker: (path, args) => ({ path, args }),
            query: () => null,
            apply: () => null,
          },
        )
        : null
      if (!act) {
        let [build] = await graph.get([String(call?.source)])
        skipped.push({
          builder: String(comp(build, 'build')?.builder),
          command: name ?? to,
          outputs: [],
          failed: 'Not run: a test runs only the commands worker.js answers',
        })
        continue
      }
      asks.push({
        call: eid,
        url: new URL(act.path.slice(1), root).href,
        headers: {
          ...told(APP, {
            call: eid,
            at: String(comp(row, 'created')?.at ?? ''),
            source: String(call?.source ?? eid),
          }),
          'content-type': 'application/json',
        },
        body: JSON.stringify(act.args),
      })
    }
    return { asks, ran: skipped }
  }

  let mail = async (args: Args) => {
    let headers = new Headers({
      'message-id': `<${mint()}@test.invalid>`,
      date: new Date().toUTCString(),
    })
    let subject = String(args.subject ?? '')
    let filing: Bundle[] = []
    let letter = await deposit({
      keep: () => Promise.resolve(),
      had: () => Promise.resolve(false),
      apply: async (rows) => {
        filing = await kernel.apply(rows, KERNEL)
      },
      file: ({ bytes, type, name }) =>
        filed(
          (q) => kernel.query(q as never, { trusted: true }),
          {
            store: blobs,
            scope: app.eid,
            naming: uploads,
            accepts: manifest.blob as Accepts | undefined,
          },
          bytes,
          type || 'application/octet-stream',
          name,
        ),
      count: () => Promise.resolve(),
      used: () => Promise.resolve(),
    }, {
      from: String(args.from ?? 'someone@test.invalid'),
      to: String(args.to ?? address),
      // A subject may hold what a header cannot, so it is read apart.
      headers: {
        get: (name) =>
          name.toLowerCase() == 'subject' ? subject : headers.get(name),
      },
      text: String(args.text ?? ''),
      ...args.html ? { html: String(args.html) } : {},
      ...args.verified == null ? {} : { verified: !!args.verified },
      attachments: ((args.attachments ?? []) as Attached[]).map((one) => ({
        name: one.name ?? 'attachment',
        type: one.type ?? mimeOf(one.name ?? ''),
        bytes: fromBase64(one.body),
      })),
    })
    return {
      letter,
      ...await woken(filing, [letter, ...filing.map((b) => b.entity.eid)]),
    }
  }

  // The worker's answer to one ask, kept as the store keeps it, and the
  // builders its rows wake in turn.
  let answered = async (args: Args) => {
    let call = String(args.call)
    let [row] = await graph.get([call])
    let build = String(comp(row, 'call')?.source)
    let name = named.get(String(comp(row, 'call')?.to)) ?? ''
    let status = Number(args.status)
    let body = String(args.body ?? '')
    let written: Bundle[] = []
    let write = async (rows: Bundle[]) => {
      let kept = await graph.apply(rows)
      written.push(...kept)
      return kept
    }
    if (status < 200 || status > 299) {
      await write([{
        entity: { eid: build },
        failed: { reason: `app worker answered ${status}: ${body}` },
      }])
    } else {
      let reply = await workerReply(
        new Response(body, {
          headers: { 'content-type': String(args.type ?? '') },
        }),
        name,
        `${space.slug}/${app.slug}`,
      )
      let eid = mint()
      await write([{
        entity: { eid },
        output: { source: call, value: reply.json ?? reply.value },
      }])
      // An answer that breaks the contract is the build's failure, read below.
      try {
        await answering(vocab)(
          { entity: { eid } } as never,
          graph.tx as never,
          write as never,
        )
      } catch { /* kept on the build */ }
    }
    let [after] = await graph.get([build])
    let made = await kernel.query(line`.built.call=${call}&*`, {
      trusted: true,
    })
    let outputs = made.map((b) => b.entity.eid)
    let failed = comp(after, 'failed')?.reason
    let next = outputs.length
      ? await woken(written, outputs)
      : { asks: [], ran: [] }
    return {
      asks: next.asks,
      ran: [{
        builder: String(comp(after, 'build')?.builder),
        command: name,
        outputs,
        ...failed ? { failed: String(failed) } : {},
      }, ...next.ran],
    }
  }

  return { person, role, mail, answered, fetch: fetched }
}

/** The rows a release stands its commands up with, which a draft's branch
 * lacks until a test has them written. */
export let commandRows = (tools: Tools): Bundle[] =>
  commands(tools).map(toolRow)
