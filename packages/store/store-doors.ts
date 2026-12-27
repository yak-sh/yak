// The doors a store answers beside its reads and writes: what it is, what it
// was told, its log, its clock, its rows on the move, and its end. All but the
// words, slots and page storage are the kernel's alone, since only the
// platform says what becomes of a store. The host lends the object's storage,
// alarm and lifetime.
import { json, readBody, refuse } from '@yaks/api'
import type { Handler, Passing } from '@yaks/api/routed'
import { APP_REWIND } from '@yaks/durable-object/bookmarks'
import { compile, lensDocAt, lensesIn } from '@yaks/lens'
import { sessionRows } from '@yaks/session/lens'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import { declarationSlot, toolsDoor } from './app-declarations.ts'
import { HEARD } from './door.ts'
import { kernelDoor } from './kernel-door.ts'
import { spoken } from './lenses.ts'
import type { LogDoors } from './log-doors.ts'
import type { Moves } from './moves.ts'
import { drafted } from './page-notice.ts'
import { storageDoor } from './page-storage.ts'
import type { ReleaseDoors } from './release-doors.ts'
import { expiring, type Expiry } from './store-expiry.ts'

/** What a host lends its store's doors. */
export type StoreDoorsHost = {
  /** the store's address, once it has been told */
  name: () => string | null
  read: (key: string) => string | null
  write: (key: string, value: string) => void
  /** keeps one of the app's declarations, free of the store's ceiling */
  declare: (word: 'uses' | 'tools', key: string, value: string) => void
  /** stands up the rows a served manifest's commands are called at */
  ensure: () => Promise<unknown>
  vocab: () => Vocab
  /** the app's own words as declared */
  manifest: () => VocabDoc
  /** the store's reads and writes, which answer `/vocab` under `/api` */
  route: Handler
  declaring: () => ReleaseDoors
  log: () => LogDoors
  bytes: () => number
  /** the file's own tables and sizes; undefined where a dry run is asked */
  physical: (at: URLSearchParams) => Response | undefined
  /** runs one declared tool for a connector */
  call: Handler
  /** a home of words this app borrows committed */
  heard: () => Promise<Response>
  erase: () => Promise<Response>
  recover: (request: Request) => Promise<Response>
  restart: () => Response | Promise<Response>
  /** arms the object to come back now */
  arm: () => Promise<unknown>
  expiry: {
    read: () => Expiry | undefined
    /** keeps a preview's end and arms for it */
    keep: (expires: Expiry) => Promise<unknown>
  }
  move: MoveHost
  /** sends one packet to every open page */
  broadcast: (packet: string, request: string) => void
  traces: {
    steer: (
      asked: { next?: unknown; rate?: unknown },
    ) => { next: number; rate: number } | string
    /** whether a captured trace has somewhere to go */
    delivery: () => boolean
  }
}

/** What a host lends the mover's door. */
export type MoveHost = {
  moves: () => Moves
  /** marks what is owed beside the rules before they are asked */
  owing: () => void
  /** whether a move of the host's own is left */
  owed: () => boolean
  /** arms the object to move what it owes, a store in the trash included */
  wake: () => Promise<unknown>
  /** where the host's own moves stand */
  beside: () => ReturnType<Moves['standings']>
  /** when the object's alarm is due */
  alarm: () => Promise<number | null>
  /** when it told its space the deaths it held */
  mourned: () => Promise<string | null>
}

type Lent = Pick<StoreDoorsHost, 'read' | 'move'>

// A sweep's one question of each store: `?rehearse=1` moves one rule's rows
// (`rule`, else the first) inside a transaction it rolls back, and says what
// it found and the `next` rule. One a request, since a rehearsal holds the
// store's thread: every rule in one held the directory for 9 s, its callers
// waiting (T-9221). Otherwise the store is woken to move what it owes, and
// says where each rule stands.
let moving = ({ read, move }: Lent): Handler => async (request) => {
  let store = read('name') ?? ''
  let asked = new URL(request.url).searchParams
  let moves = move.moves()
  if (asked.get('rehearse') == '1') {
    return Response.json({
      store,
      ...moves.rehearsed(asked.get('rule'), asked.get('past') ?? undefined),
    })
  }
  move.owing()
  if (moves.owed() || move.owed()) await move.wake()
  let rules = [...moves.standings(), ...move.beside()]
  // The alarm the object holds once woken, so a sweep sees one that is due
  // and never comes: the mover only moves from it.
  let held = await move.alarm()
  return Response.json({
    store,
    kind: read('kind'),
    rules,
    alarm: held == null ? null : new Date(held).toISOString(),
    mourned: await move.mourned(),
  })
}

/** The doors of one store, over what its host lends. */
export let storeDoors = (host: StoreDoorsHost): Passing[] => {
  let slot = (word: 'uses' | 'tools') =>
    [
      word,
      host.read,
      (key: string, value: string) => host.declare(word, key, value),
    ] as const

  // Every word this store speaks, as the documents its vocabulary was loaded
  // from: the platform's and the app's own together, where `/vocab` is the
  // app's alone. A page's @yaks/client loads them, so it routes and admits
  // what this store does and never declares a word again (T-40511).
  let words: Handler = (request) => {
    let { docs } = host.vocab()
    let speaks = spoken(request).speaks
    if (!speaks) return Response.json(docs)
    let lenses = lensesIn([lensDocAt(host.name() ?? '', host.manifest())])
    return Response.json(
      compile([...sessionRows(), ...lenses], speaks).schema(docs),
    )
  }

  // A preview's end and the draft it runs: set as it is made, and read by the
  // kernel as it runs what the preview owes.
  let preview = (handle: Handler): Handler => (request) =>
    host.name()?.startsWith('preview/')
      ? handle(request)
      : json({ error: 'NotFound', message: 'no route' }, 404)
  let expires: Handler = async (request) => {
    let at: Expiry
    try {
      at = expiring(await request.json())
    } catch (e) {
      return refuse(e, request)
    }
    await host.expiry.keep(at)
    return Response.json({ ok: true })
  }

  // Traces the next requests, or a share of them, for this incarnation.
  let trace: Handler = async (request) => {
    let steered
    try {
      steered = host.traces.steer(JSON.parse(await readBody(request)))
    } catch (e) {
      return refuse(e, request)
    }
    if (typeof steered == 'string') {
      return json({ error: 'Refused', message: steered }, 400)
    }
    let space = request.headers.get('x-yak-space')
    if (space && host.read('space') != space) host.write('space', space)
    return json({
      ...steered,
      delivery: host.traces.delivery(),
      lifetime: 'this Store incarnation; eviction clears next and rate',
    })
  }

  return [
    {
      method: '*',
      path: '/api/vocab',
      handle: (request) =>
        host.route(new Request(new URL('/vocab', request.url), request)),
    },
    { method: '*', path: '/vocab', handle: (r) => host.declaring().vocab(r) },
    { method: '*', path: '/seed', handle: (r) => host.declaring().seed(r) },
    { method: '*', path: '/vocab.json', handle: words },
    {
      method: '*',
      path: '/uses',
      handle: (request) => declarationSlot(request, ...slot('uses')),
    },
    {
      method: '*',
      path: '/tools',
      handle: (request) => {
        let [, read, write] = slot('tools')
        return toolsDoor(request, { read, write, ensure: host.ensure })
      },
    },
    {
      method: '*',
      path: '/storage',
      handle: (request) => storageDoor(request, host.read, host.write),
    },
    {
      method: '*',
      path: '/graph',
      handle: () =>
        Response.json({
          db: `do:${host.read('name') ?? ''}`,
          bytes: host.bytes(),
        }),
    },
    kernelDoor(
      'GET',
      '/inspect',
      (request) =>
        host.physical(new URL(request.url).searchParams) ??
          host.log().dryRun(request),
    ),
    kernelDoor('*', '/writes', (request) => host.log().kept(request)),
    kernelDoor('*', '/effects', (request) => host.log().effects(request)),
    kernelDoor('POST', HEARD, host.heard),
    // The app this store held is gone: everything in it, at once.
    kernelDoor('DELETE', '/', host.erase),
    // Where this object's storage stands, and putting it back: a whole store
    // going backwards is the platform's act for a member who may write it.
    kernelDoor('*', APP_REWIND, host.recover),
    kernelDoor('*', '/restore', host.recover),
    // The restart that wakes a restored object at its bookmark: this request
    // is failed by it, and the caller reads that as done.
    kernelDoor('POST', '/restart', host.restart),
    // Come back now for whatever the wakes are owed: what a restore says to
    // an app out of the trash, which armed nothing while it sat there.
    kernelDoor('POST', '/alarm', async () => {
      await host.arm()
      return Response.json({ ok: true })
    }),
    kernelDoor(
      'GET',
      '/expires',
      preview(() => Response.json(host.expiry.read() ?? null)),
    ),
    kernelDoor('POST', '/expires', preview(expires)),
    kernelDoor('POST', '/move', moving(host)),
    // Only the connector's checked store boundary reaches this runner.
    kernelDoor('POST', '/call', host.call),
    kernelDoor('POST', '/trace', trace),
    // A write to the draft this store previews, told to every page on its link
    // the way a release is.
    kernelDoor(
      '*',
      '/drafted',
      (request) =>
        drafted(request, (packet) => host.broadcast(packet, 'POST /drafted')),
    ),
  ]
}
