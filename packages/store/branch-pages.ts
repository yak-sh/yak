// The doors a page reaches on a draft's branch, its preview: each on the
// branch's own graph, sockets, words and page storage, and nothing else. Its
// writes are the draft's test data and keep no receipt in the write log, so a
// page's outbox key is let go and its write lands as sent. The host lends the
// branch's graph and sockets, its slots and its words.
import {
  type Authenticate,
  type Handler,
  json,
  readBody,
  refuse,
  signed,
} from '@yaks/api'
import type { Sockets } from '@yaks/durable-object'
import { IDEMPOTENCY } from '@yaks/durable-object/door'
import { readDoors } from '@yaks/effects'
import { FORM } from '@yaks/forms/routes'
import type { Bundle, Graph, ReadOpts } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { writer } from '@yaks/member/app-authority'
import type { Driver } from '@yaks/sql'
import { branchOf } from '@yaks/sqlite'
import { vocabFormat } from '@yaks/vocab'
import { parseTools } from '@yaks/tools/declared'
import { refusing } from '@yaks/workerd/defects'
import {
  priorSeed,
  type Read,
  redeclared,
  type Write,
} from './app-declarations.ts'
import { branchRun } from './door.ts'
import { drafted } from './page-notice.ts'
import { storageDoor } from './page-storage.ts'
import type { ReleaseDoors } from './release-doors.ts'
import { sowing } from './reseed.ts'
import { contract } from './store-schema.ts'
import type { StoreKind, StoreWords } from './store-words.ts'

/** What a page reaches of one branch's graph. */
export type BranchPage = {
  graph: Graph
  trusted?: Record<string, unknown>
  route: Handler
  reading: Handler
  live: Pick<Sockets, 'accept'>
}

/** What a host lends the pages on its store's branches. */
export type BranchPagesHost = {
  kind: () => StoreKind
  name: () => string | null | undefined
  preview: (request: Request, id: number) => Promise<Response>
  /** the storage now: an erased store opens another */
  sql: () => Driver
  read: Read
  write: Write
  words: Pick<
    StoreWords,
    'appDoc' | 'grew' | 'meant' | 'unlent' | 'unmixed' | 'unsaid'
  >
  /** the declaration a branch holds, or null where it said none */
  said: (id: number) => string | null
  /** keeps a branch's declaration and fits the schema to it, whole or not at
   * all, and composes the branch again under it */
  say: (id: number, declared: string) => void
  /** a declaration tried against the rows the store holds */
  declaring: () => Pick<ReleaseDoors, 'rows' | 'tried'>
  /** what the store weighs */
  bytes: () => number
  /** sends a packet to every page on a branch */
  broadcast: (packet: string, id: number) => void
  /** the words the app borrows, read back */
  uses: (request: Request) => Promise<Response>
  /** a branch's doors, warmed for `request` when it opens them */
  doors: (id: number, request?: Request) => Promise<BranchPage>
  /** an app's form on a graph */
  form: (request: Request, graph: Graph, id: number) => Promise<Response>
  /** the faces matching a query on a graph */
  faces: (request: Request, graph: Graph) => Promise<Response>
  /** a listing answered in windows within the read budget */
  paged: (request: Request, read: Handler) => Promise<Response>
  authenticate: Authenticate
  /** the reader a request vouches for */
  reader: (request: Request) => ReadOpts
  /** writes rows on a branch as they are */
  apply: (rows: Bundle[], branch: number) => Bundle[] | Promise<Bundle[]>
}

/** A page's doors on branch `id` of the store `host` holds. */
export let branchPages = (
  host: BranchPagesHost,
): (request: Request, id: number) => Promise<Response> => {
  let { read, write, words } = host
  let missing = () =>
    json({ error: 'NotFound', message: 'no such door on a branch' }, 404)

  // A seeded store's draft seed on its branch, merged as the release that
  // takes it would merge it (./app-declarations.ts `selectDeclaration`):
  // against the seed the branch last took, else the one the store holds. A
  // release plants nothing where the seed has not moved since the live one, so
  // nor does a branch that never took another.
  let seed = async (request: Request, graph: Graph, id: number) => {
    try {
      let params = new URL(request.url).searchParams
      let key = `seed@${id}`
      let took = read(key)
      if (!took && !params.has('moved')) return Response.json({ ok: true })
      let bundles = JSON.parse(await readBody(request)) as Bundle[]
      let previous = took
        ? JSON.parse(took) as Bundle[]
        : priorSeed(read, params.get('from')).previous ?? []
      await host.apply(
        signed(sowing(graph, bundles, previous).bundles, writer(request)),
        id,
      )
      write(key, JSON.stringify(bundles))
      return Response.json({ ok: true })
    } catch (e) {
      return refuse(e, request)
    }
  }

  // The words a draft's pages speak on its branch: its vocabulary document,
  // refused as a deploy of it would be (./release-doors.ts), and kept for the
  // branch alone. Main's declaration is untouched, so a word the draft adds is
  // one main neither speaks nor holds a row of.
  let declare = async (request: Request, id: number) => {
    let body = await readBody(request)
    try {
      if (!branchOf(host.sql(), id)) throw new Refused(`no branch ${id}`)
      let { rows, tried } = host.declaring()
      let { doc, dropped, added, kept, retyped } = redeclared(
        words,
        request,
        words.appDoc(read('vocab') ?? '{}'),
        body,
        rows,
      )
      let no = tried(doc, () => contract(host.sql(), [...dropped, ...retyped]))
      if (no) return no
      let tools = parseTools(JSON.parse(body), Object.keys(doc.$defs ?? {}))
      let declared = JSON.stringify(vocabFormat.write(doc))
      if (host.said(id) != declared) host.say(id, declared)
      write(`tools@${id}`, JSON.stringify(tools))
      return Response.json({
        ok: true,
        comps: Object.keys(doc.$defs ?? {}),
        dropped,
        added,
        kept,
      })
    } catch (e) {
      let status = refusing(e, {
        request: 'POST /vocab on a branch',
        store: host.name(),
      })
      return Response.json({
        error: 'Refused',
        message: e instanceof Error ? e.message : String(e),
      }, { status })
    }
  }

  return async (request, id) => {
    if (host.kind() != 'app') return missing()
    let path = new URL(request.url).pathname
    let kernel = request.headers.get('x-yak-kernel') == '1'
    if (kernel && path == '/draft-runtime') {
      return await host.preview(request, id)
    }
    if (kernel && path == '/tools' && request.method == 'GET') {
      return new Response(read(`tools@${id}`) ?? read('tools') ?? '{}')
    }
    if (path == '/vocab') {
      if (request.method == 'POST') return await declare(request, id)
      return Response.json(words.meant(host.said(id) ?? read('vocab') ?? '{}'))
    }
    if (path == '/storage') {
      return storageDoor(
        request,
        (key) => read(`${key}@${id}`),
        (key, value) => write(`${key}@${id}`, value),
        true,
      )
    }
    if (path == '/drafted') {
      return drafted(request, (packet) => host.broadcast(packet, id))
    }
    if (path == '/uses' && request.method == 'GET') return host.uses(request)
    if (path == '/graph') {
      return Response.json({
        db: `do:${read('name') ?? ''}`,
        bytes: host.bytes(),
      })
    }
    let on = await host.doors(
      id,
      path == '/query' || path == '/apply' ? request : undefined,
    )
    if (path.startsWith(FORM) && kernel) {
      return await host.form(request, on.graph, id)
    }
    if (path == '/seed' && request.method == 'POST' && kernel) {
      return await branchRun(() => seed(request, on.graph, id))
    }
    if (path == '/face/matches' && request.method == 'GET') {
      return await host.faces(request, on.graph)
    }
    if (path == '/api/vocab') {
      return on.route(new Request(new URL('/vocab', request.url), request))
    }
    if (path == '/vocab.json') return Response.json(on.graph.vocab.docs)
    if (path == '/query') {
      return await branchRun(() => host.paged(request, on.reading))
    }
    if (path == '/ws') {
      let actor
      try {
        actor = await host.authenticate(request)
      } catch (e) {
        return refuse(e, request)
      }
      let reader = host.reader(request)
      return on.live.accept(request, reader, { actor, speaks: reader.speaks })
    }
    if (path == '/apply') {
      let headers = new Headers(request.headers)
      headers.delete(IDEMPOTENCY)
      return await branchRun(() => on.route(new Request(request, { headers })))
    }
    if (kernel && Object.hasOwn(on.trusted ?? readDoors, path)) {
      return await branchRun(() => on.route(request))
    }
    return missing()
  }
}
