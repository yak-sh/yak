// deno-lint-ignore-file no-explicit-any
// A directory in memory with a space, `ada`, and its owner, and the connections
// acts, sign-ins and doors bound to it: what a host lends, and nothing of one.
import { docDoc } from '@yaks/doc'
import { effectDoc } from '@yaks/effects'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { type Bundle, graph, mint } from '@yaks/graph'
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
export let { ctxOf, connectionNamed, outsiders, spaceKeeps } = reads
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
export let { own, hook } = connectionDoors<any>({
  ...reads,
  ...settles,
  ...signs,
  usedBy: apps.usedBy,
  directory,
  appStore: () => {
    throw Error('no app store')
  },
  lost: () => Promise.resolve(null),
  askConnect: () => Promise.reject(Error('no ask page')),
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
    rows: {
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
  return { p: { env }, at, dir, space, person, post, shown }
}
