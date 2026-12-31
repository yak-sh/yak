// deno-lint-ignore-file no-explicit-any
// A directory in memory with a space, `ada`, and its owner, and the connections
// acts, sign-ins and doors bound to it: what a host lends, and nothing of one.
import { docDoc } from '@yaks/doc'
import { mcpDoc } from '../mcp-client/vocab.ts'
import appPermissions from '../member/app-permissions.vocab.json' with {
  type: 'json',
}
import { identityPages } from '@yaks/identity/identity-ui'
import { domainsDoc } from '../domains/vocab.ts'
import tunnelWords from '../tunnel/vocab.json' with { type: 'json' }
import { effectDoc } from '@yaks/effects'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { type Bundle, type Comp, graph, mint } from '@yaks/graph'
import { purgeEntities, restoreTrash } from '@yaks/graph/trash'
import { memoryBucket } from '@yaks/blob/memory'
import { toolsDoc } from '@yaks/tools/vocab'
import exceptionWords from '../tracker/exception.vocab.json' with {
  type: 'json',
}
import { linkRuns } from './link-tools.ts'
import { runs as listedRuns } from './listed-tools.ts'
import { runs as storeRuns } from './tools.ts'
import type { Reach } from './reach.ts'
import { kernelDoc } from '@yaks/kernel'
import { memberDoc } from '@yaks/member/vocab'
import { platformLetters } from '../mail/platform-letter.ts'
import { platformDoc } from '@yaks/platform/vocab'
import type { Line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { ramVault, secrets, secretsDoc } from '@yaks/secrets'
import type { Meta } from '@yaks/store/meta'
import { loadVocab, pick, type VocabDoc } from '@yaks/vocab'
import { directoryDoc, docs } from '../directory/directory-vocab.ts'
import { docs as mailDocs } from '../mail/vocab.ts'
import { docs as letterDocs } from '../mail/letters-vocab.ts'
import { docs as phoneDocs } from '../phone/vocab.ts'
import { docs as identityDocs } from '../identity/vocab.ts'
import { provenanceDoc } from '@yaks/provenance'
import { docs as egressDocs } from '../egress/vocab.ts'
import { install } from './integrations.ts'
import { directoryRows } from '../directory/directory.ts'
import { page } from '../site/document.ts'
import { connectionAccess } from './access.ts'
import { attempts } from './attempts.ts'
import { connectionActs } from './connection-acts.ts'
import { connectionApps } from './connection-apps.ts'
import { connectionDoors } from './connection-doors.ts'
import { need } from './connections.ts'
import { connectionReads, type Directory } from './connection-reads.ts'
import { connectionSettling } from './connection-settling.ts'
import { connectionSignIn } from './connection-signin.ts'
import { connectionRows } from './connections-rows.ts'
import { detachedBindings } from './graph.ts'

import { connectionsDoc } from './vocab.ts'

let people: VocabDoc = {
  $defs: { person: { component: true, type: 'object', properties: {} } },
}
// The first declaration of each name stands, and each extension's.
let seen = new Set<string>()
let once = (doc: VocabDoc) =>
  pick(
    doc,
    Object.entries(doc.$defs ?? {}).flatMap(([name, def]) => {
      let { extends: more } = def as { extends?: unknown }
      let key = more ? `${name} ${Object.keys((def as any).properties)}` : name
      return !seen.has(key) && !!seen.add(key) ? [name] : []
    }),
  )
let vocab = loadVocab(
  [
    platformDoc,
    kernelDoc,
    provenanceDoc,
    docDoc,
    directoryDoc,
    ...docs,
    ...mailDocs,
    ...letterDocs,
    ...phoneDocs,
    ...identityDocs,
    ...egressDocs,
    memberDoc,
    edgeDoc,
    secretsDoc,
    effectDoc,
    connectionsDoc,
    toolsDoc,
    mcpDoc,
    appPermissions as VocabDoc,
    domainsDoc,
    tunnelWords as VocabDoc,
    exceptionWords as VocabDoc,
    people,
  ].map(once),
  [edgeKeywords],
)

// A browser says who it is signed in as with `yak=<person>`, and `gone=` for a
// session that ended.
let cookie = (req: Request, name: string) =>
  new RegExp(`(^|; )${name}=([^;]+)`)
    .exec(req.headers.get('cookie') ?? '')?.[2] ?? null

/** A browser signed in as `person`. */
export let signedInAs = (_env: any, person: string) =>
  Promise.resolve(`yak=${person}`)

let meta = (env: any) => env.at as Meta
let directory = (env: any) => directoryRows(env.rows) as unknown as Directory

let reads = connectionReads<any>({ meta, directory })
export let { ctxOf, connectionNamed, outsiders, ownersOf, spaceKeeps } = reads
let letters = platformLetters<any>({
  reply: () => 'hello@yaks.app',
  apply: (env, sent) => env.at.apply(sent),
})
let settles = connectionSettling<any>({
  ...reads,
  directory,
  mail: letters.mail,
})
export let { connectionsOf, connectionsRow } = connectionRows<any, any>({
  ctxOf,
  settled: settles.settled,
  directory,
  services: () => Promise.resolve([]),
  mcpPage: () => Promise.resolve(undefined as any),
})
let apps = connectionApps(reads)
let signs = connectionSignIn<any, any>({
  ...reads,
  ...settles,
  ...attempts<any>(meta),
  directory,
  account: (req: Request) =>
    Promise.resolve({ person: cookie(req, 'yak'), role: null }),
  lapsed: (req: Request) => {
    let person = cookie(req, 'gone')
    return Promise.resolve(person ? { person, why: 'it was signed out' } : null)
  },
  live: () => Promise.resolve(true),
  listen: () => Promise.resolve(),
  mailboxFor: () => Promise.resolve(undefined),
  page,
  installing: {} as any,
})
export let { callback } = signs
export let { connecting } = connectionActs<any>({
  ...reads,
  ...settles,
  ...signs,
  meta,
  directory,
  letterRows: (env: any, letter: any) => letters.letterRows(letter, env),
  passkeys: {} as any,
  pageServers: () => Promise.resolve(undefined as any),
  sourceActed: () => Promise.resolve(null),
  mailboxFor: () => Promise.resolve(undefined),
  chooseMailbox: () => Promise.reject(Error('no mailbox')),
  lined: () => Promise.resolve(undefined),
  erasures: () => undefined,
  unlining: () => Promise.resolve(undefined),
  quieting: () => Promise.resolve(undefined),
})
let { askConnect } = identityPages(page, {
  sky: () => null,
  yak: () => null,
})
export let { own, hook } = connectionDoors<any>({
  ...reads,
  ...settles,
  ...signs,
  usedBy: apps.usedBy,
  directory,
  // An app's store, as far as a webhook writes one: it keeps what it is sent.
  appStore: (env: any, _space: any, app: any) => ({
    consume: (
      _path: string,
      read: (r: Response) => unknown,
      init: { body: string },
    ) => {
      ;(env.stored[app.eid] ??= []).push(...JSON.parse(init.body))
      return Promise.resolve(read(Response.json([])))
    },
  }),
  lost: () => Promise.resolve(new Response(null, { status: 404 })),
  askConnect,
} as any)

/** A space `ada` with its owner; `vault` false leaves nothing to keep a key. */
export let setup = async (vault = true) => {
  let kept = ramVault()
  let g: any = graph({
    vocab,
    storage: ram(vocab),
    plugins: [
      edges(vocab),
      detachedBindings(),
      connectionAccess((actor) => actor.by ?? null, 'yak'),
      secrets(kept, (rows) => g.apply(rows, { trusted: true }), vocab),
    ],
  })
  let at = {
    query: async (q: any) => await g.read(q),
    apply: async (
      rows: Bundle[],
      headers: Record<string, string> = {},
    ): Promise<Bundle[]> => {
      let by = headers['x-yak-person']
      return await g.apply(
        by ? rows.map((b) => ({ $actor: { by }, ...b })) : rows,
        { trusted: true },
      )
    },
  }
  let env: any = {
    SESSION_SECRET: 'a probe secret',
    ...vault ? { vault: kept } : {},
    at,
    BLOBS: memoryBucket().bucket,
    stored: {} as Record<string, Bundle[]>,
    rows: {
      trash: async (eids?: string[], page?: any) =>
        await g.storage.trash(eids, page),
      restoreTrash: async (id: string, eids: string[]) =>
        await restoreTrash(
          g,
          (await g.storage.trash(eids)).find((t: any) => t.id == id),
          { trusted: true },
        ),
      purgeTrash: async (id: string) => await g.storage.purgeTrash(id),
      purgeTrashEntities: async (eids: string[]) =>
        await purgeEntities(g, eids),
      query: async (q: Line) =>
        (await g.read(q)).map((r: any) => ({ ...r, policy: { revision: 0 } })),
      apply: at.apply,
    },
  }
  await at.apply(await install((q) => at.query(q)))
  let dir: any = directory(env)
  let person = mint()
  await at.apply([
    { entity: { eid: person }, person: {} },
    {
      entity: { eid: '$space' },
      doc: { title: 'ada' },
      space: { slug: 'ada', store: 'ada' },
    },
    {
      entity: { eid: '$seat' },
      member: { space: '$space', person, role: 'owner' },
    },
  ])
  let space = (await dir.space('ada'))!
  let who = { person, role: 'owner' as const }
  let post = (fields: Record<string, string | File>, search = '?space=ada') => {
    let form = new FormData()
    for (let [k, v] of Object.entries(fields)) form.set(k, v)
    return connecting(
      new Request(`https://yaks.app/manage/connections${search}`),
      env,
      space,
      who,
      form,
    )
  }
  let shown = (enable?: string[]) =>
    connectionsOf(env, space, person, { enable })
  // Every row the directory holds, as text.
  let dump = async () => JSON.stringify(await g.read('.entity&*'))
  return { p: { env }, at, dir, space, person, post, shown, dump }
}

export type Desk = Awaited<ReturnType<typeof setup>>

// What a host lends `person`'s tools: an app of the space they call, and a
// store's own tools run as them.
let reachOf = (s: Desk, person: string, approved: boolean): Reach => {
  let { env } = s.p
  let space = { eid: s.space.eid, slug: s.space.slug }
  let as = async () => ({
    person,
    role: await s.dir.role(s.space, person),
  })
  return {
    space: async () => {
      let who = await as()
      return { space, who, acting: ctxOf(env, who) }
    },
    app: async (args: Comp) => {
      let app = await s.dir.app(s.space, String(args.app))
      let who = await as()
      return { space, app, who, acting: ctxOf(env, who) }
    },
    call: async (name: string, args: Comp) => {
      let { graph } = ctxOf(env, await as())
      // The host's connector names the app by the slug, the store by its eid.
      let app = await s.dir.app(s.space, String(args.app))
      let made = await (storeRuns() as any)[name](
        { entity: { eid: mint() }, call: { args: { ...args, app: app!.eid } } },
        graph,
      )
      await graph.apply(made)
      return made
    },
    connections: {
      ctx: ctxOf(env),
      keeps: true,
      approved,
      owners: ownersOf(env),
      page: () => 'https://yaks.app/manage/ada/connections',
      each: () => 'https://ada.yaks.app/notes/api/connections',
    },
    integrations: { instructions: () => Promise.resolve('') },
  } as unknown as Reach
}

/** Run one of the connection tools as `person`, and answer its words: as the
 * space's Operator, whose person approved it, unless `approved` is false. */
export let run = async (
  s: Desk,
  person: string,
  name: string,
  args: Comp,
  approved = true,
): Promise<string> => {
  let reach = reachOf(s, person, approved)
  let tools = { ...linkRuns(reach), ...listedRuns(null, { reach }) }
  let call = {
    entity: { eid: mint() },
    call: { args: { space: s.space.slug, ...args } },
  }
  let [said] = await (tools as any)[name](call, ctxOf(s.p.env).graph)
  return String(said.content.body)
}

/** The space's app `notes`. */
export let liveApp = async (s: Desk, more: Comp = {}) => {
  await s.at.apply([{
    entity: { eid: '$app' },
    doc: { title: 'Notes' },
    app: {
      slug: 'notes',
      space: s.space.eid,
      version: 0,
      access: 'public',
      store: 'ada/notes.a1',
      ...more,
    },
  }])
  return (await s.dir.app(s.space, 'notes'))!
}

// A space whose Notes app asks each person to connect their own account
// through an integration; bob, who is nobody there; the door he connects at;
// and the connections his own page lists as his.
export let asks = async (s: Desk, integration: string, hosts?: string[]) => {
  let app = await liveApp(s)
  let c = ctxOf(s.p.env, { person: s.person, role: 'owner' })
  await c.graph.apply(
    await need(c.graph.read, {
      owner: s.space.eid,
      app: app.eid,
      integration,
      hosts,
      each: true,
      binding: 'SKY',
    }),
  )
  let bob = mint()
  await s.at.apply([{ entity: { eid: bob }, person: {} }])
  // What one request at the app's address is, to a door of the platform's.
  let asked = (
    who: any,
    init?: RequestInit,
    path = `/connections/${integration}`,
    host = 'ada.yaks.app',
  ) => ({
    env: s.p.env,
    req: new Request(`https://${host}/notes/api${path}`, init),
    path: path.split('?')[0],
    space: s.space,
    app,
    who,
    refuse: () => Promise.resolve(new Response(null, { status: 403 })),
    json: (status: unknown) => new Response(null, { status: status as number }),
  })
  let door = async (...of: Parameters<typeof asked>) =>
    (await own(asked(...of) as any))!
  let his = async () =>
    (await connectionsOf(s.p.env, s.space, bob, { own: true })).list
      .filter((c) => c.own)
  return { app, bob, asked, door, his }
}

/** A form posted to a door. */
export let posted = (fields: Record<string, string> = {}) => {
  let body = new FormData()
  for (let [k, v] of Object.entries(fields)) body.set(k, v)
  return { method: 'POST', body }
}

export let to = (r: Response) => [r.status, r.headers.get('location')]
