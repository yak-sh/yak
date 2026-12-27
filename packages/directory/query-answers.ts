// What one store answers at `/query`: the directory's reads at the revision it
// holds, an app's a page at a time under its memory, and the copies filled from
// each once its answer has left. The host lends the store's graph, memory and
// fences.
import { type Handler, served, type Tags } from '@yaks/api'
import { queryMemory } from '@yaks/durable-object'
import { answers, recalling } from '@yaks/durable-object/answered'
import type { Graph, ReadOpts } from '@yaks/graph'
import type { Row } from '@yaks/platform/directory-row'
import { whole } from '@yaks/query'
import { formatted } from '@yaks/query/corrections'
import {
  queryPage,
  sharedReads,
  storedWindow,
  subscriptionPages,
} from '@yaks/store/app-read'
import { signedQuery, STATIC_QUERY } from '@yaks/store/door'
import { queryCache } from '@yaks/store/query-cache'
import { caught, defect } from '@yaks/workerd/defects'
import { apart, elapsed } from '@yaks/workerd/hops'
import { copyOf, EPOCH } from './directory-copy.ts'
import { regionalPageAsked, regionalPageRows } from './directory.ts'
import { onceRead } from './running.ts'
import type { StoreFences } from './store-fences.ts'

/** What a store lends its query answers. */
export type QueryAnswersHost = {
  /** what the store was opened as */
  kind: () => string
  read: (key: string) => string | null
  write: (key: string, value: string) => void
  bind: () => Parameters<typeof copyOf>[0] & {
    REGIONAL_ROUTE_SPACES?: Parameters<typeof regionalPageAsked>[1]
  }
  storage: Parameters<typeof queryMemory>[0]
  /** the revision of the store's data */
  revision: () => number
  graph: () => Graph
  /** reads a page of the store's graph */
  reading: () => Handler
  /** what the caller may read */
  reader: (request: Request) => ReadOpts
  /** whether a read reaches another app's store */
  reaching: (request: Request) => boolean
  fences: StoreFences
  /** runs work past the answer, where the host can hold the object for it */
  keep: (work: () => Promise<unknown>) => void
  /** runs work once the answer has been read */
  behind: (work: () => void | Promise<void>) => void
  /** lets waiting requests in */
  yielded: () => Promise<void>
  name: () => string | null
  tags: () => Tags
}

/** One store's query answers. */
export type QueryAnswers = {
  /** `/query` */
  asked: Handler
  /** a plain listing, read through `read` */
  listed: (request: Request, read: Handler) => Response | Promise<Response>
  /** what fills the app's copy from a read's answer, if it may be copied */
  forCopy: (
    request: Request,
    graph: Graph,
  ) => Promise<((answer: Response) => void) | undefined>
  /** an app's read, a page at a time */
  paged: (request: Request, read: Handler) => Promise<Response>
  /** the windows a subscription reads */
  windows: ReturnType<typeof subscriptionPages>
}

/** The answers of one store object, made with it. */
export let queryAnswers = (host: QueryAnswersHost): QueryAnswers => {
  let { fences } = host
  let directory = () => host.kind() == 'directory'
  let watched = { route: () => '/query', tags: host.tags }
  let memory = queryMemory(host.storage, onceRead, {
    admitting: (wait) => elapsed('admission_wait', wait),
  })
  // Identical app reads in flight share one answer (@yaks/store/app-read).
  let shared = sharedReads()

  let paged = (request: Request, read: Handler): Promise<Response> =>
    queryPage(
      request,
      (page) =>
        memory(() => read(page), { signal: page.signal, admission: 'page' }),
      (read) => memory(read, { signal: request.signal, admission: 'wide' }),
      host.revision,
      (line) => storedWindow(host.graph(), whole(line), host.reader(request)),
    )

  // A refusal of a line this door answered under the same words is the
  // deploy's, not the caller's (@yaks/durable-object/answered), and is reported
  // here. A new line is kept a beat after its answer was read (./running.ts
  // `BEAT`), so the read never waits for the write to be confirmed. A keep that
  // fails is reported in words an object whose storage is gone can still say
  // (`name`), since it runs on a timer after the answer.
  let recalled = recalling(
    answers({
      read: () => host.read('answered'),
      write: (value) => host.write('answered', value),
    }),
    (error) => defect(error, { request: 'query', store: host.name() }),
    host.behind,
    onceRead,
  )

  let answered = async (
    request: Request,
    reading = host.reading(),
  ): Promise<Response> => {
    let url = new URL(request.url)
    let line = url.searchParams.get('q') ?? ''
    let text = formatted(line)
    if (text) {
      let e = new TypeError(`a query was sent as ${text}`)
      defect(e, { request: 'query', store: host.read('name') })
      throw e
    }
    let words = [host.read('vocab') ?? '', host.read('uses') ?? '']
    return await recalled(
      words,
      line,
      () =>
        host.kind() == 'app'
          ? shared(
            JSON.stringify([
              line,
              url.searchParams.get('live'),
              url.searchParams.get('listing'),
              host.reader(request),
              host.revision(),
              ...words,
            ]),
            request,
            (asked) => paged(asked, reading),
          )
          : memory(() => reading(request)),
    )
  }

  let still = queryCache(host.revision, (request) => answered(request))

  // A finite read of stored rows can fill only the epoch it began at.
  let forCopy: QueryAnswers['forCopy'] = async (request, graph) => {
    let store = host.read('name')
    if (
      fences.closed() || !store || !host.bind().SERVING_COPY ||
      host.kind() != 'app' ||
      host.read('app') !== request.headers.get('x-yak-app') ||
      host.read('release') !== request.headers.get('x-yak-release')
    ) return
    let signed = signedQuery(store, request)
    if (!signed) return
    // Hosts that lend only the directory's older serving door cannot
    // validate a protected answer. Leave their app mutation path alone.
    if (!copyOf(host.bind())?.current) return
    let line = new URL(request.url).searchParams.get('q') ?? ''
    // Only local reads belong to this epoch. Even if a borrowed home is
    // currently unavailable, a later read could need its rows and authority.
    if (host.reaching(request)) return
    try {
      if (!await storedWindow(graph, whole(line), host.reader(request))) return
      if (host.read('app-copy-revision') == null) {
        host.write('app-copy-revision', '0')
        await fences.mutate('open app query copy', () => {})
      }
    } catch (error) {
      caught(error, { request: 'open app query copy' })
      return
    }
    let copy = fences.appCopy()
    if (!copy) return
    let at = fences.committed(), { key } = signed
    return (answer) => {
      if (!answer.ok || at !== fences.committed() || fences.closed()) return
      let snapshot = answer.clone()
      host.keep(() =>
        apart(async () => {
          let body = await snapshot.text()
          if (body.length > 64 * 1024 || fences.closed()) return
          if (await copy.put(at, key, body)) return
          await fences.mend(copy)
          await copy.put(at, key, body)
        }).catch((error) => caught(error, { request: 'app copy fill' }))
      )
    }
  }

  // Fills a region's copy of a page's route once the directory's own copy
  // holds the revision it was read at.
  let regional = (request: Request, answer: Response, revision: string) => {
    let bind = host.bind()
    let route = answer.ok && bind.SERVING_COPY &&
      regionalPageAsked(request, bind.REGIONAL_ROUTE_SPACES)
    if (!route) return
    let snapshot = answer.clone()
    let { key, space, app, region } = route
    host.keep(() =>
      apart(async () => {
        await host.yielded()
        if (!await fences.confirmed(revision)) return
        let body = await snapshot.text()
        if (regionalPageRows(JSON.parse(body) as Row[], space, app)) {
          await fences.regional().publish(region, Number(revision), key, body)
        }
      }).catch((e) => caught(e, { request: 'regional route fill', region }))
    )
  }

  return {
    // Watched as @yaks/api watches its own doors (`served`): a failure is
    // answered with the `x-request-id` its console line names, and a refusal is
    // the caller's, answered at its status.
    asked: served(async (request) => {
      if (!directory()) {
        // Capture before any yield: a read begun before a mutation cannot fill
        // the copy at the newer revision, even if its response arrives
        // afterwards.
        let keep = await forCopy(request, host.graph())
        let answer = await answered(request)
        keep?.(answer)
        return answer
      }
      let copy = fences.copy()
      if (copy && new URL(request.url).searchParams.get('mend') == '1') {
        await fences.mend(copy)
      }
      let revision = host.read('directory-revision') ?? '0'
      let answer = await (request.headers.get(STATIC_QUERY) == '1'
        ? still(request)
        : answered(request))
      regional(request, answer, revision)
      let headers = new Headers(answer.headers)
      headers.set(EPOCH, revision)
      return new Response(answer.body, { status: answer.status, headers })
    }, watched),
    // The listing a plain read began with is passed in: a full start that
    // begins while the read yields clears the store's own, and the read must
    // not look it up again (bug fc9e4b16).
    listed: (request, read) =>
      served((request) => answered(request, read), watched)(request),
    forCopy,
    paged,
    windows: subscriptionPages(memory, host.revision),
  }
}
