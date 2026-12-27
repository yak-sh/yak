// An app's store answering across itself and the homes of the words it borrows
// (./homes.ts), as one reach: a read naming a borrowed word, a write that may
// carry one, the words its pages load and the lines its pages watch. The host
// lends the store's own door, its directory and its reach over the homes.
import type { Directory } from '@yaks/platform/directory-client'
import {
  type Handler,
  type PeerWriter,
  readBody,
  served,
  type Tags,
} from '@yaks/api'
import { UNREAD as UNREAD_ROWS } from '@yaks/api/headers'
import { INTENT } from '@yaks/api/log'
import { type Reached, reached } from '@yaks/api/reached'
import {
  type Door as StoreDoor,
  doorOf as opened,
  IDEMPOTENCY,
} from '@yaks/durable-object/door'
import { type Bundle, type ReadOpts, type Reduced } from '@yaks/graph'
import { misfit } from '@yaks/graph/errors'
import { vouched, vouchedAs, type Who } from '@yaks/platform/caller'
import { listed, type Row } from '@yaks/platform/listing'
import { type Line, whole as wholeLine } from '@yaks/query'
import { borrows, withBorrowedDocs } from '@yaks/reach'
import { type Vocab, type VocabDoc } from '@yaks/vocab'
import { BINARY } from '@yaks/vocab/wire'
import { refusing } from '@yaks/workerd/defects'
import { ACROSS, BRANCH, HEED } from './door.ts'
import {
  type Homes,
  personAtHome,
  previewHomeReader,
  reachIn,
  unlent,
} from './homes.ts'
import { answered } from './meta.ts'
import type { borrowedDocs as docsFor, homesOf as homesFor } from './homes.ts'
import type { Reach, Reaches } from './store-reach.ts'

/** The words an app borrows, each to the slug of the app that homes it. */
export type Uses = Record<string, string>

/** What a host lends an app's store to answer across the homes of the words
 * it borrows. */
export type AcrossHost<E> = {
  env: () => E
  directory: () => Pick<Directory, 'appAt' | 'page' | 'previewLinkAt'>
  /** ./homes.ts `homesOf` and `borrowedDocs`, bound to the host */
  homesOf: ReturnType<typeof homesFor<E>>
  borrowedDocs: ReturnType<typeof docsFor<E>>
  read: Reaches<E>['read']
  written: Reaches<E>['written']
  /** whether this store is an app's, the only kind that borrows */
  serves: () => boolean
  /** selects the release a request serves, true where the store cannot start */
  stopped: (request: Request) => Promise<boolean>
  /** the words borrowed by the release a request names */
  selected: (request: Request) => Uses
  /** the words borrowed by the serving release */
  uses: () => Uses
  app: () => string | null
  name: () => string
  /** this store's own door */
  fetch: (request: Request) => Promise<Response>
  /** a listing answered in windows within the read budget */
  paged: (request: Request, read: Handler) => Promise<Response>
  /** who opened a socket's watch */
  opener: (opts?: ReadOpts, writer?: PeerWriter) => Who
  /** told of a watch's line that was refused */
  mistook: (error: unknown, line: string, branch?: number) => void
  tags: () => Tags
}

/** One app's store, answering across the homes of the words it borrows. */
export type Across = {
  /** the answer across this store and its homes, or null where it answers
   * alone */
  answer: (request: Request) => Promise<Response | null>
  /** a page's watches of lines naming a borrowed word, on main or a branch */
  watches: (branch: number | undefined, feed: () => void) => Reached
}

let ACROSSED = ['/query', '/apply', '/vocab.json', '/api/vocab']

// A write that may cross into a home: a batch in JSON, as a page's door sends
// one. A bulk load or a packed batch is the store's own wire, applied here.
let crosses = (request: Request) => {
  let type = request.headers.get('content-type') ?? ''
  return request.method == 'POST' && !type.includes('ndjson') &&
    type.split(';')[0].trim() != BINARY
}

// An answer's body read as JSON, as the `T` its door answers, or its refusal
// thrown as the store said it.
let whole = async <T>(r: Response): Promise<T> => {
  if (!r.ok) throw await answered(r)
  return await r.json()
}

export let across = <E>(host: AcrossHost<E>): Across => {
  // A refusal across homes, in the store's own wire, at the status the
  // kernel's doors give it (@yaks/workerd/defects `refusing`): a home's
  // refusal keeps its own.
  let refusal = (e: unknown): Response =>
    Response.json({
      error: e instanceof Error ? e.name : 'Error',
      message: e instanceof Error ? e.message : String(e),
      ...(misfit(e) ? { misfit: true } : {}),
    }, { status: refusing(e, host.tags()) })

  // This store as a member of its own reach: each request made with `base`'s
  // headers beneath its own, its caller and words included, and answered by
  // this store alone.
  let itself = (base: HeadersInit): StoreDoor => {
    let held = new Headers(base)
    for (let h of [ACROSS, IDEMPOTENCY, 'content-type', 'content-length']) {
      held.delete(h)
    }
    return opened((req) => {
      let headers = new Headers(held)
      req.headers.forEach((value, name) => headers.set(name, value))
      return host.fetch(new Request(req, { headers }))
    })
  }

  // A wide listing across homes pages within the read budget as this store's
  // own listing does: each window is one member read.
  let listing = (request: Request, reach: Reach[]) =>
    host.paged(request, async (page) => {
      let at = new URL(page.url)
      try {
        return Response.json(
          await host.read(
            host.env(),
            reach,
            wholeLine(at.searchParams.get('q') ?? ''),
            at.searchParams.get('live') == '1',
          ),
        )
      } catch (e) {
        return refusal(e)
      }
    })

  let applied = async (request: Request, reach: Reach[]) => {
    let said = (name: string) => {
      let value = request.headers.get(name)
      return value == null ? {} : { [name]: value }
    }
    let out = await host.written(
      host.env(),
      reach,
      reach[0],
      JSON.parse(await readBody(request)),
      { ...said('x-yak-title'), ...said(IDEMPOTENCY), ...said(INTENT) },
      new URL(request.url).searchParams.has('check'),
    )
    return Response.json(
      out.bundles,
      out.unread ? { headers: { [UNREAD_ROWS]: String(out.unread) } } : {},
    )
  }

  // The words a page loads: this store's, as it answers them alone, and the
  // borrowed ones, from their homes' declarations.
  let spoken = async (path: string, reach: Reach[], uses: Uses) => {
    let own = reach[0].door!
    let [local, borrowed] = await Promise.all([
      own.consume<VocabDoc[]>('/vocab.json', whole),
      host.borrowedDocs(host.env(), reach, uses),
    ])
    let docs = withBorrowedDocs(local, borrowed)
    if (path == '/vocab.json') return Response.json(docs)
    let { keywords } = await own.consume<Pick<Vocab, 'keywords'>>(
      '/api/vocab',
      whole,
    )
    return Response.json({ docs, keywords })
  }

  let composed = (reach: Reach[], uses: Uses): Handler =>
    served(async (request) => {
      let path = new URL(request.url).pathname
      try {
        if (path == '/query') return await listing(request, reach)
        if (path == '/apply') return await applied(request, reach)
        return await spoken(path, reach, uses)
      } catch (e) {
        return refusal(e)
      }
    }, { route: () => 'across', tags: () => host.tags() })

  // A door that asks for it (`ACROSS`) is answered across this store and the
  // homes of the words its app uses (@yaks/reach): a read naming one of them,
  // any write while it borrows from a home the caller may read, and the words
  // its pages load. It is taken ahead of the write log and the draft gate,
  // since this store's own part comes back through its door as any caller's
  // does (`itself`), and so is logged, gated and counted as one.
  let answer = async (request: Request): Promise<Response | null> => {
    let url = new URL(request.url), path = url.pathname
    if (request.headers.get(ACROSS) != '1' || !ACROSSED.includes(path)) {
      return null
    }
    if (!host.serves() || await host.stopped(request)) return null
    let uses = host.selected(request)
    if (!Object.keys(uses).length) return null
    let line = url.searchParams.get('q') ?? ''
    if (path == '/query' && !borrows(line, uses)) return null
    if (path == '/apply' && !crosses(request)) return null
    let app = request.headers.get('x-yak-app') ?? host.app()
    if (!app) return null
    let who = vouchedAs(request.headers)
    let dir = host.directory()
    let found = await host.homesOf(
      host.env(),
      dir,
      app,
      uses,
      path == '/apply'
        ? personAtHome(app, who)
        : await previewHomeReader(dir, app, who),
    )
    let no = found && path == '/query' && unlent(found, who, line, uses)
    if (no) return refusal(no)
    let speaks = request.headers.get('x-yak-speaks')
    let reach = found && reachIn(found, who, {
      door: itself(request.headers),
      headers: speaks ? { 'x-yak-speaks': speaks } : {},
    })
    if (!reach || reach.length < 2) return null
    return await composed(reach, uses)(request)
  }

  // Each watch is answered across this store and the homes of its words as its
  // opener (@yaks/api/reached), asked again on each commit here and on each
  // home's news (`/heard`). Each read asks the homes with this store's name
  // beside (`HEED`), so a home knows whom to tell. Where its homes are, and
  // who may read them, is the directory's word as each round of reads asks it:
  // the reads one commit or one home's news raises share an answer per person,
  // and the next round asks again.
  let watches = (branch: number | undefined, feed: () => void): Reached => {
    let asking = new Map<string | null, Promise<Homes | null>>()
    let homes = async (app: string, uses: Uses, asker: Who) => {
      let dir = host.directory()
      let person = await previewHomeReader(dir, app, asker)
      let same = asking.get(person)
      if (same) return same
      let found = host.homesOf(host.env(), dir, app, uses, person)
        .finally(() => asking.delete(person))
      asking.set(person, found)
      return found
    }
    return reached({
      read: async (line, opts, writer) => {
        feed()
        let name = host.name()
        let asker = host.opener(opts, writer)
        let speaks: Record<string, string> = opts?.speaks
          ? { 'x-yak-speaks': JSON.stringify(opts.speaks) }
          : {}
        let door = itself({
          'x-store': name,
          ...(branch == null ? {} : { [BRANCH]: String(branch) }),
          ...vouched(asker),
          ...speaks,
        })
        let app = host.app()
        let uses = host.uses()
        let at = app && await homes(app, uses, asker)
        if (!at) {
          let rows = await door.consume<Row[] | Reduced>(
            `/query?q=${encodeURIComponent(line)}&listing=1`,
            whole,
          )
          return Array.isArray(rows) ? listed(rows, line) as Bundle[] : rows
        }
        let no = unlent(at, asker, line, uses)
        if (no) throw no
        let reach = reachIn(at, asker, { door, headers: speaks }, {
          [HEED]: name,
        })
        return await host.read(host.env(), reach, line as Line) as
          | Bundle[]
          | Reduced
      },
      refused: (error, line) => host.mistook(error, line, branch),
      tags: host.tags(),
    })
  }

  return { answer, watches }
}
