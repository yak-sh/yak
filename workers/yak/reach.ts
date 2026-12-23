// yaks.app's reach (@yaks/reach): every store a caller can read, each one a
// member of one composition. A read that names no app is one question asked
// of every store, answered as one bundle per eid, and a write sends each
// component to the store that word lives in; the fan-out, the split and the
// merge are the package's. What is here is the door each member is: a
// store's Durable Object, asked at `GET /query` and `POST /apply`, vouched for
// the caller, and its vocabulary as the directory last accepted it. tools.ts
// owns which stores are in reach.
import { listed, names, type Row, STAMPS } from '@yaks/platform/listing'
import type { Bundle } from '@yaks/graph'
import { type Trash, trashOrder, type TrashPage } from '@yaks/graph/trash'
import { requested } from '@yaks/graph/bundle'
import { sha256 } from '@yaks/graph'
import { type Door, IDEMPOTENCY } from '@yaks/durable-object/door'
import { queryJson, rehandshake } from '@yaks/durable-object'
import { applyBatches } from '@yaks/api'
import { UNREAD } from '@yaks/api/headers'
import { durable, INTENT, Pending } from '@yaks/api/log'
import { FILED } from '@yaks/api/refuse'
import { misfit, Refused, STATUS, status } from '@yaks/graph/errors'
import { CallError, claimConflict } from '@yaks/tools/errors'
import { appStore, META_STORE, ranked, storeName } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import { edits, mode } from '@yaks/member'
import { declarationOf } from './declaration.ts'
import { compile, lensesIn } from '@yaks/lens'
import {
  lensDocAt,
  sessionRows,
  spoken as lensSpoken,
} from '@yaks/platform/lenses'
import { appVocab, lentDocs, platformVocab, taught } from './vocab.ts'
import { appKeywords, packagesOf } from '@yaks/platform/manifest-words'
import { type Clock, once, system } from '@yaks/fp'
import { type Asked, bareLine, type Line } from '@yaks/query'
import {
  type Ask,
  type Frame,
  type Member,
  reach as composition,
} from '@yaks/reach'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { refuse, rejected } from '@yaks/tools/arguments'
import { caught, reported } from '@yaks/workerd/defects'
import { said as told } from '@yaks/api/log'
import { answered } from '@yaks/platform/meta'
import { sandboxed } from '@yaks/platform/installs'
import { overBudget } from '@yaks/platform/directory-pages'
import { trashSearch } from '@yaks/platform/trash-wire'
import {
  filterBytes,
  holding,
  namedFilters,
  type Published,
} from './eid-filter.ts'

export type { Ask }

// The words the PLATFORM says in every store, including its vocabulary and
// journal. A word outside this list was declared by an app, which is what
// makes it the most specific thing said about a row. Composed on first use.
let core = once((): Vocab => appVocab())

// The directory has no app-owned vocab.json for `/vocab` to answer: its own
// words are the documents shipped with the platform. Keep only the words not
// already in every store, the same shape an app's `/vocab` answers, so routing
// and alias derivation see `secret.name` and the rest of the directory's own
// identities without treating shared words as though only it declared them.
let platformWords = once((): VocabDoc => {
  let vocab = platformVocab()
  let shared = new Set(core().all)
  return {
    title: 'platform',
    $defs: Object.fromEntries(
      vocab.all.filter((name) => !shared.has(name))
        .map((name) => [name, vocab.def(name)!]),
    ),
  }
})

// One store in reach: the app, the space it is in, and who the caller is
// there. `at` is what a bundle names as the component's home.
export type Reach = {
  space: Space
  app: App
  who: Who
  /** This store's caller vocabulary, retained throughout a composed read. */
  headers?: Record<string, string>
  /** How the store is reached, where it is not through its Durable Object's
   * stub: a store composing its own reach answers its own part itself. */
  door?: Door
}

export let at = (r: { space: Space; app: App }) =>
  `${r.space.slug}/${r.app.slug}`

// A reach's words, composed once per distinct set of words and lent packages:
// every composed read asks for them, and the same caller's reach says the
// same words call after call. Loading a vocabulary is the costly part of a
// read that names no app; the most recently asked few are kept.
let unions = new Map<string, Vocab>()
let spokenOnce = (key: string, load: () => Vocab): Vocab => {
  let kept = unions.get(key) ?? load()
  unions.delete(key)
  unions.set(key, kept)
  if (unions.size > 32) unions.delete(unions.keys().next().value!)
  return kept
}

// The space's language, and the platform's listing rule: a stamp leaves a
// listing unless the line names it (listing.ts `listed`), so one fetched only
// to order by leaves the answer too. A store left out of a read is reported
// with its space and app, which is what its `at` spells.
let fan = once(() =>
  composition({
    core: core(),
    // And the words the apps' `"platform"` dependencies lend, beneath their
    // own.
    union: (defs, docs) => {
      let packages = [...new Set(docs.flatMap(packagesOf))].sort()
      return spokenOnce(JSON.stringify([defs, packages]), () =>
        loadVocab(
          [
            ...core().docs,
            ...lentDocs({ $defs: defs, packages }),
            { title: 'space', $defs: defs },
          ],
          appKeywords,
        ))
    },
    hidden: (comp, line) => STAMPS.includes(comp) && !names(line, comp),
    silent: (e, m) => {
      let [space, app] = m.at.split('/')
      caught(e, { request: 'reach', space, app })
    },
    // A member's page over the Store read budget is refused whole, so its
    // reader narrows the window (@yaks/platform/query-page).
    stops: overBudget,
  })
)

let doorAt = (env: Env, r: Reach): Door =>
  r.door ?? appStore(env.STORE, r.space, r.app, env)

/** Retained app removals visible to named editors in this reach. The directory
 * retains credentials and private rows, and has its own recovery interface. */
export let trashed = async (
  env: Env,
  reach: Reach[],
  eids?: string[],
  page: TrashPage = {},
): Promise<Trash[]> => {
  if (eids && !eids.length) return []
  let stores = reach.filter((r) =>
    storeName(r.space, r.app) != META_STORE && r.who.person &&
    ['owner', 'editor'].includes(r.who.role ?? '')
  )
  let read = async (page: TrashPage): Promise<Trash[]> =>
    (await Promise.all(stores.map((r) =>
      doorAt(env, r).consume(
        `/trash?${trashSearch(eids, page)}`,
        async (res) => {
          if (!res.ok) throw await answered(res)
          return await res.json() as Trash[]
        },
        {},
        { ...vouched(r.who), ...r.headers },
      )
    ))).flat()
  let before = page.before ??
    (page.after ? (await read({ id: page.after, limit: 1 }))[0] : undefined)
  if (page.after && !before) {
    throw new Refused('the trash cursor is no longer available')
  }
  let groups = await read({
    ...page,
    after: undefined,
    ...before ? { before } : {},
  })
  return groups.sort(trashOrder).slice(0, page.limit ?? 20)
}

// One store as a member: its /query and /apply doors, vouched, and its words.
//
// A read is answered by the listing rule every other door answers by
// (listing.ts), cut by `said`, the line the caller asked: a composed read asks
// each store a part of the line and then gathers the bundle by `id=`, and the
// listing rule applied to those words hid the stamps the caller had named
// (C-32800 item 4). The question carries the same door's screen an app's page
// asks with (listing.ts `asking`), because an app's store keeps person rows as
// its own bookkeeping, and a person titled with what to call them matches
// `.doc` like any row. A refusal is thrown as the store's own sentence, after
// the store's address.
//
// A write's `check` rehearses the batch: every phase runs and the transaction
// is rolled back (@yaks/graph `check`). The access rule is the page's: an
// owner or editor writes, and so does anyone at all when the app is open.
let rejectedBy = async (response: Response, address: string, write = false) => {
  let no = await answered(response)
  let claim = response.status == STATUS.Stale ? claimConflict(no) : undefined
  let eid = write && response.status == STATUS.Stale && no.name == 'Stale' &&
      'eid' in no && typeof no.eid == 'string'
    ? no.eid
    : undefined
  let error = claim
    ? refuse('conflict', `${address}: ${claim}\n${no.message}`)
    : eid
    ? refuse(
      'conflict',
      `${address}: ${no.message}\nRe-read with graph_query ${
        JSON.stringify({ q: `id=${eid}&.in=${address}` })
      }, then merge your edit and retry with the current token.`,
    )
    : rejected(response.status, `${address}: ${no.message}`)
  if (misfit(no)) Object.assign(error, { misfit: true })
  if (response.headers.has(FILED)) reported(error)
  return error
}

// Whether a store's filter (eid-filter.ts) says what this reach reads of it:
// one read on a branch, through a mount or through its own door reads other
// rows than the store's main ones.
let filtered = (r: Reach) => !r.door && r.app.branch == null && !r.app.mount

// Heard from each store's write answer that leaves deleted rows out (`UNREAD`).
type Unread = (rows: number, check: boolean) => void

let memberOf = (
  env: Env,
  r: Reach,
  headers: Record<string, string> = {},
  filters?: () => Promise<Map<string, Published>>,
  unread?: Unread,
): Member => ({
  at: at(r),
  name: r.app.slug,
  space: r.space.slug,
  sandboxed: sandboxed(r.app),
  asker: JSON.stringify([r.who.person, r.who.role, r.who.guest ?? false]),
  vocab: () => vocabAt(env, r.space, r.app, r.headers),
  holds: async () =>
    filters && filtered(r)
      ? holding(filterBytes(env), (await filters()).get(r.app.eid))
      : undefined,
  read: async (line, { said, live = false } = {}) => {
    let asked = bareLine(line)
    let door = doorAt(env, r)
    let bundles = await door.consume(
      `/query?q=${encodeURIComponent(asked)}${live ? '&live=1' : ''}&listing=1`,
      async (res) => {
        // Said with the store's address, as a write's refusal is: in a read of
        // several, it says whose words the sentence speaks of.
        if (!res.ok) throw await rejectedBy(res, at(r))
        return await queryJson(res)
      },
      {},
      { ...vouched(r.who), ...r.headers },
    )
    return Array.isArray(bundles)
      ? listed(bundles as Row[], said ?? asked) as Bundle[]
      : bundles
  },
  watch: (line, sink) =>
    watching(doorAt(env, r), at(r), line, sink, {
      ...vouched(r.who),
      ...r.headers,
    }),
  apply: (entities, check) => {
    if (!edits(mode(r.app.access), r.who.role)) {
      throw refuse('access', `not a writer of ${at(r)}`)
    }
    let door = doorAt(env, r)
    return applyBatches(
      entities,
      { ...vouched(r.who), ...r.headers, ...headers },
      (body, sent) =>
        door.consume(`/apply${check ? '?check=1' : ''}`, async (res) => {
          // A write the store's log kept (@yaks/api/log) lands later, in order: the
          // agent is told so rather than that it failed, so it does not send it
          // twice.
          if (res.status == 202) {
            throw new Pending(`${at(r)}: ${await told(res)}`)
          }
          if (!res.ok) throw await rejectedBy(res, at(r), true)
          let n = Number(res.headers.get(UNREAD))
          if (n) unread?.(n, check)
          return await res.json() as Bundle[]
        }, {
          method: 'POST',
          body,
        }, sent),
    ).catch((error) => {
      if (error instanceof Pending) throw refuse('unavailable', error.message)
      throw error
    })
  },
})

// A socket as the runtime hands a Worker one: accepted before it is used.
type Wire = {
  accept: () => void
  send: (text: string) => void
  close: (code?: number) => void
  addEventListener: (
    type: 'message' | 'close' | 'error',
    fn: (e: { data?: unknown; code?: number; reason?: string }) => void,
  ) => void
}

// How long a store's socket that closed waits before it opens again: a wait
// drawn at random below `wait`, which doubles from `FIRST` to `MOST` while the
// socket keeps failing, and starts again at `FIRST` only once a socket has
// held for `HELD`. Drawn at random, a deploy that closes every tab's socket
// at once has them open again spread across the wait rather than together,
// and one a store accepts and closes again (a refusal, an overload) backs off
// rather than coming back four times a second. One the store fails to open
// is tried again the same way, and said only once the wait is `MOST`.
let FIRST = 1_000
let MOST = 30_000
let HELD = 10_000
// How long a socket that held waits before it opens again, drawn at random
// below this, by path. Every signed-in tab in every isolate holds one on the
// platform store's `/person/ws`, and that one object is reset together for a
// code update (up to 30 minutes after each deploy, wrangler.toml), so its
// sockets come back over ten seconds rather than one (bug dbe06394).
let SPREAD: Record<string, number> = { '/person/ws': 10_000 }

type Watch = (
  door: Door,
  at: string,
  line: string,
  sink: (frame: Frame) => void,
  headers: Record<string, string>,
  path?: string,
  saying?: (say: (frame: unknown) => void) => () => void,
  handshake?: Handshake,
) => () => void

/** The caller's credentials read again, for a socket the store closed asking
 * for a new handshake (@yaks/durable-object `rehandshake`); none when the
 * caller no longer stands there. */
type Handshake = () => Promise<Record<string, string> | undefined>

/** One socket per store, path and caller, carrying every line watched there
 * (graph.ts `/ws`), as the caller: each frame it sends, its id taken off, to
 * the line it answers. A tab keeps one (reach-door.ts), so its lines at one
 * store cost that store one socket, however many it watches. A socket that
 * drops (a deploy, an evicted object) opens again after a wait (`FIRST`,
 * `MOST`, `HELD`), and each line's first answer then is said with `reset`,
 * since what left while it was away is said no other way. One the store
 * refuses to open is said to each line as the store's refusal and left
 * closed; one that failed is tried again, quietly until it has failed through
 * the longest wait. `saying`, when given, is handed
 * each socket as it opens, to say on it what the caller has to say (a tab's
 * whereabouts), and what it returns is called when that socket goes; lines
 * with something to say share a socket only with lines that do too. A socket
 * the store closed asking for a new handshake opens again with what
 * `handshake` reads then, never with the headers it refused; when it reads
 * none, each line is told the store refused it. The last line closed closes
 * the socket. */
export let socketsOf = (
  { clock = system, random = Math.random }: {
    clock?: Clock
    random?: () => number
  } = {},
): Watch => {
  let held = new Map<string, ReturnType<typeof shared>>()
  return (door, at, line, sink, headers, path = '/ws', saying, handshake) => {
    let key = JSON.stringify([path, at, headers, !!saying])
    let add = held.get(key)
    if (!add) {
      add = shared(
        door,
        at,
        headers,
        path,
        saying,
        clock,
        random,
        () => held.delete(key),
        handshake,
      )
      held.set(key, add)
    }
    return add(line, sink)
  }
}

/** One line watched on a socket of its own (`socketsOf`). */
export let watching: Watch = (...args) => socketsOf()(...args)

// One socket at a store, and the lines watched on it.
let shared = (
  door: Door,
  at: string,
  headers: Record<string, string>,
  path: string,
  saying: ((say: (frame: unknown) => void) => () => void) | undefined,
  clock: Clock,
  random: () => number,
  done: () => void,
  handshake?: Handshake,
) => {
  type Line = { line: string; sink: (frame: Frame) => void; first: boolean }
  let lines = new Map<string, Line>()
  let next = 0, wait = FIRST, again = false, opening = false, held = false
  // Whether the store last closed the socket asking for a new handshake.
  let stale = false
  let wire: Wire | undefined
  let timer: (() => void) | undefined
  let steady: (() => void) | undefined
  let unsay: (() => void) | undefined
  let each = (frame: Frame) => {
    for (let one of lines.values()) one.sink(frame)
  }
  let subscribe = (ws: Wire, id: string, one: Line) => {
    one.first = again
    ws.send(JSON.stringify({ subscribe: one.line, id }))
  }
  let gone = () => {
    unsay?.()
    unsay = undefined
    steady?.()
    steady = undefined
  }
  let open = async () => {
    if (stale) {
      let fresh = await handshake!()
      if (!fresh) {
        throw Object.assign(rejected(403, `${at}: no longer allowed`), {
          status: 403,
        })
      }
      headers = fresh
      stale = false
    }
    let res = await door(path, { headers: { upgrade: 'websocket' } }, headers)
    let ws = (res as Response & { webSocket?: Wire }).webSocket
    if (!ws) {
      let code = res.status == 101 || path != '/ws' && res.status == 404
        ? 503
        : res.status
      throw Object.assign(
        rejected(code, `${at}: ${await told(res)}`),
        { status: code },
      )
    }
    ws.accept()
    if (!lines.size) return ws.close(1000)
    wire = ws
    steady = clock.after(HELD, () => {
      wait = FIRST
      held = true
    })
    ws.addEventListener('message', (e) => {
      if (wire != ws) return
      let id: string, frame: Frame
      try {
        let { id: was, ...said } = JSON.parse(String(e.data)) as Frame
        id = String(was)
        frame = said
      } catch (error) {
        caught(error, { request: 'reach member socket frame', store: at })
        ws.close(1011)
        retry()
        return
      }
      let one = lines.get(id)
      if (!one) return
      if (one.first && frame.bundles) frame.reset = true
      if (frame.bundles) one.first = false
      one.sink(frame)
      if (path != '/ws' && frame.refused) {
        let { error } = frame.refused as { error?: string }
        if (status(Object.assign(new Error(), { name: error })) >= 500) {
          ws.close(1011)
          retry()
        }
      }
    })
    ws.addEventListener('close', (e) => {
      if (wire != ws) return
      if (handshake && rehandshake(e.code, e.reason)) stale = true
      retry()
    })
    for (let [id, one] of lines) subscribe(ws, id, one)
    unsay = saying?.((frame) => wire == ws && ws.send(JSON.stringify(frame)))
  }
  let retry = () => {
    if (!lines.size || timer !== undefined) return
    gone()
    wire = undefined
    again = true
    let within = held ? SPREAD[path] ?? wait : wait
    held = false
    timer = clock.after(random() * within, () => {
      timer = undefined
      start()
    })
    wait = Math.min(wait * 2, MOST)
  }
  let start = () => {
    if (!lines.size) return
    opening = true
    open().finally(() => opening = false).catch((e) => {
      if (!lines.size) return
      if (((e as { status?: number })?.status ?? status(e)) < 500) {
        return each({ refused: e })
      }
      // A store that failed to open (one taking new code, or one waiting on
      // another that is) is tried again quietly, and its lines are told, and
      // the failure reported, only once it has failed through the longest
      // wait.
      if (wait == MOST) {
        each({ refused: e })
        caught(e, { request: 'reach member socket', store: at })
      }
      retry()
    })
  }
  return (line: string, sink: (frame: Frame) => void) => {
    let id = `w${next++}`
    let one: Line = { line, sink, first: false }
    lines.set(id, one)
    // A socket refused for good opens again for a line asked anew.
    if (wire) subscribe(wire, id, one)
    else if (!opening && timer === undefined) start()
    return () => {
      if (!lines.delete(id)) return
      if (lines.size) {
        return void wire?.send(JSON.stringify({ unsubscribe: id }))
      }
      done()
      gone()
      timer?.()
      timer = undefined
      wire?.close(1000)
      wire = undefined
    }
  }
}

/** A read no store answers live, kept live: `read` is sent to `sink` whole
 * at once, and again each time a line it reads from moves, as `moved` watches
 * it. The first answer `moved` gives is what was just read, and a read asked
 * while one is in flight waits for it, so moves coming fast read once. What
 * `moved` refuses, and a read that fails, is said as the refusal. */
export let rereading = (
  read: () => Promise<Bundle[]>,
  moved: (sink: (frame: Frame) => void) => () => void,
  sink: (frame: Frame) => void,
): () => void => {
  let closed = false, reading = false, again = false, heard = false
  let ask = async () => {
    if (reading) return void (again = true)
    reading = true
    try {
      let bundles = await read()
      if (!closed) sink({ bundles, reset: true })
    } catch (error) {
      if (!closed) sink({ refused: error })
    }
    reading = false
    if (again && !closed) {
      again = false
      void ask()
    }
  }
  void ask()
  let stop = moved((frame) => {
    if (closed) return
    if (frame.refused) return sink({ refused: frame.refused })
    if (!frame.bundles) return
    if (heard || frame.reset) void ask()
    heard = true
  })
  return () => {
    closed = true
    stop()
  }
}

// The reach as members, ranked as a space's homes are (directory.ts `ranked`),
// and the one named among them: routing goes by identity, so a named store
// already in reach is that very member.
let membersOf = (
  env: Env,
  reach: Reach[],
  named?: Reach,
  headers?: Record<string, string>,
  unread?: Unread,
) => {
  let order = ranked(reach, (r) => r.app)
  // Which filter each store names, asked of the directory once, and only by
  // a read that goes to stores it has not found the eid in before.
  let asked: Promise<Map<string, Published>> | undefined
  let filters = () =>
    asked ??= env.STORE
      ? namedFilters(env.STORE, order.filter(filtered).map((r) => r.app.eid))
        .catch(() => new Map())
      : Promise.resolve(new Map())
  let members = order.map((r) => memberOf(env, r, headers, filters, unread))
  let i = named ? order.indexOf(named) : -1
  let one = named &&
    (i >= 0 ? members[i] : memberOf(env, named, headers, undefined, unread))
  return { members, named: one, order }
}

/** The read, whole (@yaks/reach `read`): one store's own answer, or every
 * store's merged into one bundle per eid. */
export let read = <Q extends string>(
  env: Env,
  reach: Reach[],
  line: Q & Asked<Q>,
  live = false,
): Promise<unknown> =>
  fan().read(membersOf(env, reach).members, line as Line, live).catch(
    (error) => {
      throw schooled(env, error)
    },
  )

// A word none of the reach's stores declares is refused by the reach itself,
// once (@yaks/reach `speakers`), so no store's read door is there to say where
// a word of the caller's own comes from: this door says it instead
// (vocab.ts `taught`).
let schooled = (env: Env, error: unknown): unknown => {
  if (!(error instanceof CallError)) return error
  let summary = taught(error.summary, env)
  return summary == error.summary
    ? error
    : new CallError(error.code, summary, error.detail)
}

/** The read, live (@yaks/reach `watch`): `sink` is sent each frame its
 * answer moves by, until what it returns is called. */
export let watch = (
  env: Env,
  reach: Reach[],
  line: string,
  sink: (frame: Frame) => void,
): () => void =>
  fan().watch(
    membersOf(env, reach).members,
    line,
    (frame) =>
      sink(
        'refused' in frame
          ? { ...frame, refused: schooled(env, frame.refused) }
          : frame,
      ),
  )

/** These eids, whole, out of every store that holds a piece of one. */
export let composed = (
  env: Env,
  reach: Reach[],
  eids: string[],
  ask: Ask = {},
) => fan().composed(membersOf(env, reach).members, eids, ask)

/** The same merged read with the member addresses that supplied its rows. */
export let located = (
  env: Env,
  reach: Reach[],
  eids: string[],
  ask: Ask = {},
) => fan().located(membersOf(env, reach).members, eids, ask)

// The words one store declares as its own — its `vocab.json` as the store last
// accepted it (T-32502), read back through the same door the deploy wrote it
// at and loaded as the document it means (vocab.ts `meant`).
// A component nobody declares is the platform's, and every store speaks it. A
// store that cannot answer says nothing, which reads as an app with no words
// of its own.
//
// Words are release metadata. Discovery and schema translation must never
// wake a Store merely to ask which declaration its directory pointer selects.
export let vocabAt = async (
  env: Env,
  space: Space,
  app: App,
  headers: Record<string, string> = {},
): Promise<VocabDoc> => {
  if (at({ space, app }) == META_STORE) return platformWords()
  let doc = (await declarationOf(env, space, app)).vocab
  let speaks =
    lensSpoken(new Request('https://store/vocab', { headers })).speaks
  if (!speaks) return doc
  let docs = compile([
    ...sessionRows(),
    ...lensesIn([lensDocAt(storeName(space, app), doc)]),
  ], speaks)
    .schema(appVocab(doc).docs)
  let own = new Set(Object.keys(doc.$defs ?? {}))
  return {
    ...doc,
    $defs: Object.fromEntries(
      docs.flatMap((d) =>
        Object.entries(d.$defs ?? {}).filter(([name]) => own.has(name))
      ),
    ),
  }
}

/** The batch, split by component into one part per store. */
export let routed = async (
  env: Env,
  reach: Reach[],
  named: Reach | undefined,
  bundles: Bundle[],
  key?: string,
) => {
  let { members, named: one, order } = membersOf(env, reach, named)
  let stores = new Map(members.map((m, i) => [m, order[i]]))
  if (one && named) stores.set(one, named)
  let { parts, aliases } = await fan().routed(members, one, bundles, key)
  return {
    parts: parts.map(({ member, entities }) => ({
      r: stores.get(member)!,
      entities,
    })),
    aliases,
  }
}

// Marks caller data in the invocation ledger and carries a selected space, if
// any, to the writer. It is removed before routing and cannot come from JSON.
export let writeSpace = Symbol('writeSpace')

// The write, whole (@yaks/reach `written`): routed, rehearsed everywhere,
// then committed.
export let written = (
  env: Env,
  reach: Reach[],
  named: Reach | undefined,
  bundles: Bundle[],
  headers: Record<string, string> = {},
  check = false,
  defaultSpace?: () => Promise<string | undefined>,
): Promise<{
  bundles: Bundle[]
  aliases: Record<string, string>
  where: string
  /** deleted rows `bundles` leaves out, the caller not one who may read them */
  unread?: number
}> => {
  // Every `$` word the wire carries. The split rebuilds each part out of the
  // keys it knows, so one it does not know would be dropped on the way to a
  // store and the caller would never hear about it — `$num: true` coming back
  // as a write with no number and no word why is exactly what @yaks/graph
  // `requested` refuses, said here because this door is where it would be
  // lost. `$app` is the door's own (agent.ts `aimed`), which is why it is
  // named beside the graph's.
  requested(bundles, ['$app'])
  let key = new Headers(headers).get(IDEMPOTENCY)
  if (durable(key) && !new Headers(headers).has(INTENT)) {
    headers = { ...headers, [INTENT]: sha256(JSON.stringify(bundles)) }
  }
  let unread = 0
  let { members, named: one } = membersOf(
    env,
    reach,
    named,
    headers,
    // A write across stores rehearses each first, and that answer is not told.
    (rows, rehearsal) => {
      if (rehearsal == check) unread += rows
    },
  )
  return fan().written(members, one, bundles, {
    key: durable(key) ? key! : undefined,
    check,
    defaultSpace,
  }).then((out) => unread ? { ...out, unread } : out)
}
