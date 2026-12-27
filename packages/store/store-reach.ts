// The caller's stores as members of @yaks/reach: each app's store read,
// watched and written as them, and one bundle per entity out of them all. A
// host lends the way to a store, what it declares and the words it speaks.
import { listed, names, type Row, STAMPS } from '@yaks/platform/listing'
import { type Bundle, sha256 } from '@yaks/graph'
import { type Trash, trashOrder, type TrashPage } from '@yaks/graph/trash'
import { requested } from '@yaks/graph/bundle'
import { type Door, IDEMPOTENCY } from '@yaks/durable-object/door'
import { queryJson } from '@yaks/durable-object'
import { applyBatches } from '@yaks/api'
import { UNREAD } from '@yaks/api/headers'
import { durable, INTENT, Pending, said as told } from '@yaks/api/log'
import { FILED } from '@yaks/api/refuse'
import { misfit, Refused, STATUS } from '@yaks/graph/errors'
import {
  CallError,
  claimConflict,
  commandRef,
  refusalWords,
} from '@yaks/tools/errors'
import type { App, Space } from '@yaks/platform/directory-types'
import { vouched, type Who } from '@yaks/platform/caller'
import { edits, mode } from '@yaks/member'
import { compile, lensDocAt, lensesIn } from '@yaks/lens'
import { sessionRows } from '@yaks/session/lens'
import { spoken as lensSpoken } from './lenses.ts'
import { appKeywords, packagesOf } from './manifest-words.ts'
import { once } from '@yaks/fp'
import { type Asked, bareLine, type Line } from '@yaks/query'
import {
  type Ask,
  type Frame,
  type Member,
  type Outside,
  reach as composition,
} from '@yaks/reach'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { refuse, rejected } from '@yaks/tools/arguments'
import { caught, reported } from '@yaks/workerd/defects'
import { answered } from './meta.ts'
import { sandboxed } from '@yaks/platform/installs'
import { overBudget } from '@yaks/query/paged'
import { type Restored, trashSearch } from './trash-wire.ts'
import { PLATFORM_STORE as META_STORE } from '@yaks/platform/names'
import { ranked } from '@yaks/platform/platform-helpers'
import { storeName } from '@yaks/platform/names'
import type { Host } from '@yaks/platform/host'
import type { Published } from '@yaks/platform/eid-filter-types'
import type { StoreWords } from './store-words.ts'
import { watching } from './store-sockets.ts'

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

export let at = (r: { space: Space; app: App }): string =>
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
export let rejectedBy = async (
  response: Response,
  address: string,
  write = false,
) => {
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
      refusalWords(
        `${address}: ${no.message}\nRe-read with `,
        commandRef('graph_query', { q: `id=${eid}&.in=${address}` }),
        ', then merge your edit and retry with the current token.',
      ),
    )
    : rejected(response.status, `${address}: ${no.message}`)
  if (misfit(no)) Object.assign(error, { misfit: true })
  if (response.headers.has(FILED)) reported(error)
  return error
}

// Whether a store's filter (@yaks/directory/eid-filter) says what this reach reads of it:
// one read on a branch, through a mount or through its own door reads other
// rows than the store's main ones.
let filtered = (r: Reach) => !r.door && r.app.branch == null && !r.app.mount

// Heard from each store's write answer that leaves deleted rows out (`UNREAD`).
type Unread = (rows: number, check: boolean) => void

// Marks caller data in the invocation ledger and carries a selected space, if
// any, to the writer. It is removed before routing and cannot come from JSON.
export let writeSpace: symbol = Symbol('writeSpace')

/** What a host lends to reach its stores. */
export type ReachHost<E> = {
  /** the words its stores speak, asked for when first needed */
  words: () => Pick<
    StoreWords,
    'appVocab' | 'lentDocs' | 'platformVocab' | 'taught'
  >
  store: (env: E, space: Space, app: App) => Door
  /** what an app's live release declares */
  declaration: (
    env: E,
    space: Space,
    app: App,
  ) => Promise<{ vocab: VocabDoc }>
  /** the filter each of these apps last published, by its eid */
  filtersOf: (env: E, apps: string[]) => Promise<Map<string, Published>>
  /** which eids a store may hold, as its published filter says */
  holds: (
    env: E,
    published: Published | undefined,
  ) => ReturnType<NonNullable<Member['holds']>>
}

/** Reading and writing across stores, as {@link reachesOf} binds them. */
export type Reaches<E> = {
  trashed: (
    env: E,
    reach: Reach[],
    eids?: string[],
    page?: TrashPage,
  ) => Promise<Trash[]>
  restore: (
    env: E,
    groups: Trash[],
    headers: Record<string, string>,
  ) => Promise<Restored>
  read: <Q extends string>(
    env: E,
    reach: Reach[],
    line: Q & Asked<Q>,
    live?: boolean,
  ) => Promise<unknown>
  watch: (
    env: E,
    reach: Reach[],
    line: string,
    sink: (frame: Frame) => void,
  ) => () => void
  composed: (
    env: E,
    reach: Reach[],
    eids: string[],
    ask?: Ask,
  ) => Promise<Bundle[]>
  located: (
    env: E,
    reach: Reach[],
    eids: string[],
    ask?: Ask,
  ) => Promise<{ bundles: Bundle[]; sources: Set<string> }>
  vocabAt: (
    env: E,
    space: Space,
    app: App,
    headers?: Record<string, string>,
  ) => Promise<VocabDoc>
  routed: (
    env: E,
    reach: Reach[],
    named: Reach | undefined,
    bundles: Bundle[],
    key?: string,
  ) => Promise<{
    parts: { r: Reach; entities: Bundle[] }[]
    aliases: Record<string, string>
  }>
  written: (
    env: E,
    reach: Reach[],
    named: Reach | undefined,
    bundles: Bundle[],
    headers?: Record<string, string>,
    check?: boolean,
    defaultSpace?: () => Promise<string | undefined>,
    outside?: Outside,
  ) => Promise<{
    bundles: Bundle[]
    aliases: Record<string, string>
    where: string
    unread?: number
  }>
}

/** The reach over one host's stores. */
export let reachesOf = <E extends Host>(
  { words, store, declaration, filtersOf, holds }: ReachHost<E>,
): Reaches<E> => {
  // The words the PLATFORM says in every store, including its vocabulary and
  // journal. A word outside this list was declared by an app, which is what
  // makes it the most specific thing said about a row. Composed on first use.
  let core = once((): Vocab => words().appVocab())

  // The directory has no app-owned vocab.json for `/vocab` to answer: its own
  // words are the documents shipped with the platform. Keep only the words not
  // already in every store, the same shape an app's `/vocab` answers, so routing
  // and alias derivation see `secret.name` and the rest of the directory's own
  // identities without treating shared words as though only it declared them.
  let platformWords = once((): VocabDoc => {
    let vocab = words().platformVocab()
    let shared = new Set(core().all)
    return {
      title: 'platform',
      $defs: Object.fromEntries(
        vocab.all.filter((name) => !shared.has(name))
          .map((name) => [name, vocab.def(name)!]),
      ),
    }
  })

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
              ...words().lentDocs({ $defs: defs, packages }),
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

  let archive = Symbol('archive store')

  /** Retained app removals visible to named editors in this reach. The directory
   * retains credentials and private rows, and has its own recovery interface. */
  let trashed = async (
    env: E,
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
      (await Promise.all(
        stores.map((r) =>
          (r.door ?? store(env, r.space, r.app)).consume(
            `/trash?${trashSearch(eids, page)}`,
            async (res) => {
              if (!res.ok) throw await answered(res)
              let groups = await res.json() as Trash[]
              return groups.map((group) => ({ ...group, [archive]: r }))
            },
            {},
            { ...vouched(r.who), ...r.headers },
          )
        ),
      )).flat()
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

  // Restore at the source store, where tombstones, visibility, and the
  // original stamped values are known. Never route a snapshot as a new write.
  let restore: Reaches<E>['restore'] = async (env, groups, headers) => {
    let sources = new Map<Reach, { id: string; eids: string[] }[]>()
    for (let group of groups) {
      let { id, bundles } = group
      // The selection consists of the actual groups returned by `trashed`.
      // The caller never supplies a store or a bundle to the restore door.
      let r = (group as Trash & { [archive]?: Reach })[archive]
      if (!r) {
        throw new Refused('the source of this retained deletion is unavailable')
      }
      let at = sources.get(r) ?? []
      at.push({ id, eids: bundles.map((b) => b.entity.eid) })
      sources.set(r, at)
    }
    let out = await Promise.all(
      [...sources].map(([r, groups]) =>
        (r.door ?? store(env, r.space, r.app)).consume(
          '/trash/restore',
          async (res) => {
            if (!res.ok) throw await rejectedBy(res, at(r), true)
            return await res.json() as Restored
          },
          {
            method: 'POST',
            body: JSON.stringify(groups.length == 1 ? groups[0] : { groups }),
          },
          { ...vouched(r.who), ...r.headers, ...headers },
        )
      ),
    )
    return {
      bundles: out.flatMap((r) => r.bundles),
      notices: out.flatMap((r) => r.notices),
    }
  }

  let memberOf = (
    env: E,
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
        ? holds(env, (await filters()).get(r.app.eid))
        : undefined,
    read: async (line, { said, live = false } = {}) => {
      let asked = bareLine(line)
      let door = r.door ?? store(env, r.space, r.app)
      let bundles = await door.consume(
        `/query?q=${encodeURIComponent(asked)}${
          live ? '&live=1' : ''
        }&listing=1`,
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
      watching(r.door ?? store(env, r.space, r.app), at(r), line, sink, {
        ...vouched(r.who),
        ...r.headers,
      }),
    apply: (entities, check) => {
      if (!edits(mode(r.app.access), r.who.role)) {
        throw refuse('access', `not a writer of ${at(r)}`)
      }
      let door = r.door ?? store(env, r.space, r.app)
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

  // The reach as members, ranked as a space's homes are (directory.ts `ranked`),
  // and the one named among them: routing goes by identity, so a named store
  // already in reach is that very member.
  let membersOf = (
    env: E,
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
      asked ??= filtersOf(env, order.filter(filtered).map((r) => r.app.eid))
    let members = order.map((r) => memberOf(env, r, headers, filters, unread))
    let i = named ? order.indexOf(named) : -1
    let one = named &&
      (i >= 0 ? members[i] : memberOf(env, named, headers, undefined, unread))
    return { members, named: one, order }
  }

  /** The read, whole (@yaks/reach `read`): one store's own answer, or every
   * store's merged into one bundle per eid. */
  let read: Reaches<E>['read'] = (env, reach, line, live = false) =>
    fan().read(membersOf(env, reach).members, line as Line, live).catch(
      (error) => {
        throw schooled(env, error)
      },
    )

  // A word none of the reach's stores declares is refused by the reach itself,
  // once (@yaks/reach `speakers`), so no store's read door is there to say where
  // a word of the caller's own comes from: this door says it instead
  // (vocab.ts `taught`).
  let schooled = (env: E, error: unknown): unknown => {
    if (!(error instanceof CallError)) return error
    let summary = words().taught(error.summary, env)
    return summary.text == error.summary
      ? error
      : new CallError(error.code, summary, error.detail)
  }

  /** The read, live (@yaks/reach `watch`): `sink` is sent each frame its
   * answer moves by, until what it returns is called. */
  let watch = (
    env: E,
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
  let composed = (
    env: E,
    reach: Reach[],
    eids: string[],
    ask: Ask = {},
  ) => fan().composed(membersOf(env, reach).members, eids, ask)

  /** The same merged read with the member addresses that supplied its rows. */
  let located = (
    env: E,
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
  let vocabAt = async (
    env: E,
    space: Space,
    app: App,
    headers: Record<string, string> = {},
  ): Promise<VocabDoc> => {
    if (at({ space, app }) == META_STORE) return platformWords()
    let doc = (await declaration(env, space, app)).vocab
    let speaks =
      lensSpoken(new Request('https://store/vocab', { headers })).speaks
    if (!speaks) return doc
    let docs = compile([
      ...sessionRows(),
      ...lensesIn([lensDocAt(storeName(space, app), doc)]),
    ], speaks)
      .schema(words().appVocab(doc).docs)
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
  let routed = async (
    env: E,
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

  // The write, whole (@yaks/reach `written`): routed, rehearsed everywhere,
  // then committed.
  let written = (
    env: E,
    reach: Reach[],
    named: Reach | undefined,
    bundles: Bundle[],
    headers: Record<string, string> = {},
    check = false,
    defaultSpace?: () => Promise<string | undefined>,
    outside?: Outside,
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
      outside,
    }).then((out) => unread ? { ...out, unread } : out)
  }

  return {
    trashed,
    restore,
    read,
    watch,
    composed,
    located,
    vocabAt,
    routed,
    written,
  }
}
