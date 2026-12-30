// A caller's reach as one graph: every app they can read asked together and
// answered as one bundle per entity, and each write routed to the app that
// declares its words. It is a composition and not a database: DDL and a
// transaction throw, since nothing calls them. A host lends the caller's
// admission, its stores and its words.
import type { VocabDoc } from '@yaks/vocab'
import {
  applyOptions,
  type ApplyOpts,
  type Bundle,
  type Eid,
  type Graph,
  namespaceViews,
  type Plugin,
  type Query,
  type ReadTx,
  type Reduced,
  type Row,
  type Storage,
  type Tool,
  type Tx,
} from '@yaks/graph'
import { addressing, aggregate, bareHandles, fits } from '@yaks/graph/read'
import { composed as perEntity } from '@yaks/graph/bundle'
import { counted } from '@yaks/graph/trash'
import { answers } from '@yaks/graph/tools'
import { detached } from '@yaks/graph/storage'
import { Refused } from '@yaks/graph/errors'
import { conjoin, line, parse, stringify, whole } from '@yaks/query'
import { corrections, nearestFirst } from '@yaks/query/corrections'
import { addressed, wordish } from '@yaks/alias'
import { edges } from '@yaks/edge'
import { hexOf, SHORT } from '@yaks/id'
import { starting } from '@yaks/id/graph'
import type { CoreOpts, Search } from '@yaks/mcp'
import { answerWith } from '@yaks/tools/schema'
import {
  type KindDecl,
  missingComponent,
  noComponent,
  type PropSchema,
  Unknown,
  type Vocab,
} from '@yaks/vocab'
import { elapsed } from '@yaks/workerd/hops'
import { sharing } from '@yaks/workerd/shared'
import { packagesOf } from './manifest-words.ts'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { type DraftVocab, type Unreleased, unreleased } from './draft-vocab.ts'
import { lined } from './page-wire.ts'
import { scope, unasked } from './query-line.ts'
import { QUERY_GUIDE, queryProperty, queryRefusal } from './query-refusal.ts'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { refuse } from '@yaks/tools/arguments'
import { caught } from '@yaks/workerd/defects'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Directory } from '@yaks/platform/directory-client'
import { releaseOf } from '@yaks/platform/platform-helpers'
import { ranked } from '@yaks/platform/platform-helpers'
import { PLATFORM_STORE as META_STORE } from '@yaks/platform/names'
import type { Outside } from '@yaks/reach'
import type { Who } from '@yaks/platform/caller'
import { at, type Reach, type Reaches, writeSpace } from './store-reach.ts'
import type { StoreWords } from './store-words.ts'
import { minted } from '@yaks/graph/identity'
import { aimedAt, exactIds, inWriteSpace } from './write-space.ts'

/** The bindings a composed read takes of a host's environment. */
export type ComposingEnv = Host & {
  BLOBS: Parameters<typeof r2RawObjects>[0] & object
}

/** One caller, as the composition reads them. */
export type Composing<E> = {
  env: E
  dir: Directory
  person: string
  /** the one app a conversation opened inside it reaches */
  contentApp?: string
  /** hears each app a call read or wrote */
  activityApp?: (app: App) => void
  /** a fresh view of the directory, once a store refused an old one */
  reopen?: (fresh?: boolean) => Directory
}

/** What a draft says of the names a schema read asked for: the live words with
 * the draft's added and a note that they are unreleased, or why it has none. */
export type DraftedNames =
  | { vocab: Vocab; note: string }
  | { detail: RefusalText }

/** What a host lends the composition. */
export type ComposingHost<E, C> = {
  stores: () => Reaches<E>
  words: () =>
    & Pick<
      StoreWords,
      | 'appVocab'
      | 'platformVocab'
      | 'wordAdvice'
    >
    & { operatorDoc?: VocabDoc }
  /** the vocabulary of the caller's selected draft of an app */
  draftVocab: (ctx: C, target: Reach) => Promise<DraftVocab | undefined>
  /** every app the caller can read */
  inReach: (ctx: C) => Promise<Reach[]>
  /** the app a call names, open to its guests too */
  inAppRows: (
    ctx: C,
    args: Record<string, unknown>,
    write?: boolean,
  ) => Promise<Reach>
  inSpace: (
    ctx: C,
    args: Record<string, unknown>,
    write?: boolean,
    over?: boolean,
  ) => Promise<{ space: Space }>
  /** the space a call naming none implies */
  defaultSpace: (ctx: C) => Promise<Space | undefined>
  /** the store beside the apps, in `space` or any of the caller's, that holds
   * every row these ids name */
  outside?: (ctx: C, ids: string[], space?: string) => ReturnType<Outside>
  /** whether a store refused a call made on a superseded directory */
  unavailable: (error: unknown) => boolean
  /** one store's own answer to a line */
  queried: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    line: string,
    live?: boolean,
    headers?: Record<string, string>,
  ) => Promise<unknown>
  /** the stores whose lexicon admits these words */
  narrowed: (env: E, reach: Reach[], words: string) => Promise<Reach[]>
  /** the headers naming who writes */
  titling: (dir: Directory, person: string) => Promise<Record<string, string>>
  /** read these apps' declarations together, before each is asked for */
  declarationsFor: (
    env: E,
    apps: Reach[],
    person?: string,
  ) => Promise<unknown>
  /** the generic tools, narrowed by space and app */
  core: (
    ctx: C,
    opts: CoreOpts,
    spaceAt: (slug: unknown) => Promise<{ eid: string }>,
    vocabIn: (space: string) => Promise<Vocab>,
    vocabAt: (app: string) => Promise<Vocab>,
    /** the graph a text edit reads what it changes from: the app it names, or
     * wherever a write naming none, kept to `space` if given, would land */
    editIn: (graph: Graph, app?: string, space?: string) => Promise<Graph>,
    /** what the caller's draft in that app, space or whole reach says of
     * names the live vocabulary lacks */
    draftIn: (
      names: string[],
      app?: string,
      space?: string,
    ) => Promise<DraftedNames | undefined>,
  ) => Tool[]
  /** the platform's own tools, as plugins on the graph */
  plugins: (ctx: C) => Plugin[]
  guide: () => Pick<CoreOpts, 'aim' | 'undo' | 'narrow'>
  /** the guide page documenting a component */
  page: (
    comp: string,
    env: E,
  ) => ReturnType<NonNullable<CoreOpts['guide']>>
}

/** The composition over one host's stores. */
export type Composition<C> = {
  named: (
    ctx: C,
    said: string,
    write?: boolean,
    reach?: Reach[],
  ) => Promise<Reach>
  searching: (ctx: C, reach: Reach[]) => Search
  connected: (
    ctx: C,
    reach: Reach[],
    graph: Graph,
  ) =>
    & { graph: Graph; core: Tool[]; search: Search }
    & Pick<CoreOpts, 'guide' | 'undo' | 'narrow'>
  renewing: (
    ctx: C,
    reach: Reach[],
    again?: () => Promise<Reach[]>,
  ) => <T>(run: () => Promise<T>) => Promise<T>
  reachWrite: (
    ctx: C,
    reach: Reach[],
    bundles: Bundle[],
    check?: boolean,
    headers?: Record<string, string>,
    unread?: (rows: number) => void,
  ) => Promise<Bundle[]>
  reaching: (ctx: C, reach: Reach[]) => Promise<Graph>
}

/**
 * A row as this platform answers it, and the output schema every tool here
 * whose answer is entities is listed with: the generic bundle, and the two
 * words a row says about itself beside its components. `kind` is what the
 * entity is, on every row a store or the composing read answers (graph.ts
 * `#kind`, @yaks/reach `composed`); `space` is the space a row answers for where
 * two spaces mean two things by one word (T-32728). Both are documented on the
 * rows graph_query answers (public/docs/querying.md, entities.md). The
 * directory also stores `space` as a component, so that name can carry the
 * ordinary component object or its cleared value too.
 */
export let ROWS: ReturnType<typeof answerWith> = answerWith({
  kind: { type: 'string' },
  space: { type: ['string', 'object', 'null'] },
})

/** Compose the stores a host lends. */
export let compositionOf = <E extends ComposingEnv, C extends Composing<E>>(
  lent: ComposingHost<E, C>,
): Composition<C> => {
  let { stores, words } = lent

  /**
   * One app, named: `recipes`, or `space/app` where a slug means two things.
   *
   * Naming is also what reaches the platform's own store, which is in nobody's
   * ordinary reach on purpose (directory.ts `spaces`, apps.ts `kernels`) — its
   * owner's door to it is this tier, and this is how they open it. The same
   * door is how the platform's admin reaches any app's rows: named by space and
   * app, they stand there as its owner (tool.ts `roleIn`).
   */
  let named = async (
    ctx: C,
    said: string,
    write = false,
    reach?: Reach[],
  ): Promise<Reach> => {
    if (ctx.contentApp) {
      let [target] = (reach ?? await lent.inReach(ctx)).filter((
        { space, app },
      ) =>
        app.eid == ctx.contentApp &&
        [app.eid, app.slug, `${space.slug}/${app.slug}`].includes(said)
      )
      if (!target) {
        throw refuse('access', 'This conversation only reaches its app.')
      }
      return target
    }
    // A named app in the composed reach needs the caller's standing. The
    // anonymous door resolves the app from the call itself (anon.ts `opened`).
    if (!ctx.person) {
      throw refuse(
        'access',
        `signed out, a read cannot name an app on the query line (.in=${said}) ` +
          '— name space and app on the call itself',
      )
    }
    let [one, two] = said.split('/')
    if (!two) {
      let found = (reach ?? await lent.inReach(ctx)).filter((r) =>
        r.app.slug == one || r.app.eid == one
      )
      if (found.length == 1 && !write) return found[0]
      if (found.some((r) => r.who.guest)) {
        if (found.length > 1) {
          throw refuse(
            'arguments',
            `${one} is in ${
              found.map((r) => r.space.slug).join(' and ')
            } — say which space`,
          )
        }
        let [{ space, app }] = found
        return lent.inAppRows(ctx, { space: space.slug, app: app.slug }, write)
      }
    }
    let args = two ? { space: one, app: two } : { app: one }
    return lent.inAppRows(ctx, args, write)
  }

  // The identity operand list, wherever it appears on a line: `.entity.eid=a,b` — which
  // is what the page's `id=` becomes (@yaks/store/page-wire `lined`) — names a set rather than
  // comparing a property, so its operands are ids and a word among them may be a
  // name (T-34390, @yaks/alias). `.entity.eid!=` and the rest are untouched: this is the
  // one operator whose right-hand side is an identity.
  let IDS = /(^|&)(\.entity\.eid=)([^&]*)/g

  // Replace each name in the line with the entity it names. A line without
  // identity operands needs no lookup. A retired UUID can itself be a name.
  let byName = async (
    tx: Pick<ReadTx, 'get'>,
    line: string,
  ): Promise<string> => {
    let said = [...line.matchAll(IDS)]
      .flatMap((m) => m[3].split(',')).filter(wordish)
    if (!said.length) return line
    let at = await addressed(tx, said)
    if (!at.size) return line
    return line.replaceAll(
      IDS,
      (_, pre, key, vals) =>
        `${pre}${key}${
          String(vals).split(',').map((v) => at.get(v) ?? v).join(',')
        }`,
    )
  }

  // The ids a caller passed → the eids they name, across the reach: a name
  // (@yaks/alias), and a short handle (`#3b5bc70420`, @yaks/id `short`), which
  // is how every entity no store has numbered shows, so it is what a caller
  // copies out of an answer to read again. Each store resolves its own handles;
  // the reach asks every store for the eids the handle starts, as @yaks/id's
  // plugin asks one. A handle several eids start with is refused naming a few,
  // unless `loose`, which leaves it out as `Graph.named` does.
  let reached = async (
    tx: ReadTx,
    vocab: Vocab,
    ids: string[],
    loose = false,
  ): Promise<Map<string, Eid>> => {
    let at = await addressed(tx, ids)
    let handles = [...new Set(ids)].filter((id) =>
      !at.has(id) && SHORT.test(id)
    )
    let starts = await Promise.all(
      handles.map((id) => starting(tx, hexOf(id))),
    )
    handles.forEach((id, i) => {
      let eids = starts[i]
      if (eids.length == 1) at.set(id, eids[0])
      else if (eids.length && !loose) throw refuse('arguments', fits(id, eids))
    })
    for (
      let [id, eid] of await bareHandles(
        tx,
        vocab,
        ids.filter((id) => !at.has(id)),
      )
    ) {
      if (typeof eid == 'string') at.set(id, eid)
      else if (!loose) throw refuse('arguments', fits(id, eid))
    }
    return at
  }

  // A composition is not a database: these are the members of `Graph` that only
  // mean something to an adapter that owns bytes, and nothing calls them here.
  let nope = (what: string) => (): never => {
    throw new Error(`the reach is composed, not stored — no ${what}`)
  }

  // A reduction comes back from the reach already reduced: a store's `/query`
  // door, or the composing read's own `.count`, answers `{count: n}`. `rows` is
  // what a reduction is made from (@yaks/graph `reduced` reads them), so the
  // value goes back as the rows that make it, and `graph_query` answers a count
  // the same way whichever graph is behind it.
  let unreduced = (value: Reduced): Row[] =>
    'count' in value
      ? [{ n: value.count }]
      : 'tally' in value
      ? Object.entries(value.tally).map(([v, n]) => ({ value: v, n }))
      : value.distinct.map((v) => ({ value: v }))

  // The one read `graph_show` makes, and the only reason this Graph carries a
  // storage at all: these eids, whole, out of every store that holds a piece of
  // one (@yaks/reach `composed`).
  let held = (
    ctx: C,
    reach: Reach[],
    fresh: <T>(run: () => Promise<T>) => Promise<T> = (run) => run(),
  ): Storage => {
    let self: Storage
    // The reach's answer to a line, and whether the line asked for a reduction.
    // A tree is the graph's own read (a reference looked up by title, a tool's
    // query), already in the store's grammar, so it is written as text and not
    // translated again.
    let asked = async (q: Query) => {
      let { said, line } = scope(stringify(q))
      let matches = said ? aimedAt(reach, said) : []
      let known = matches.length == 1 ? matches[0] : undefined
      let where = said ? [known || await named(ctx, said)] : reach
      if (said && !line) throw refuse('arguments', unasked(said))
      // An agent's grammar is the page's (guide.md): `id=`, `limit=` and `after=`
      // where the store writes `.entity.eid=`, `.limit=` and `.after=`, and a value
      // written as it reads rather than as a store would parse it. One
      // translation for every door a person's own line arrives at (@yaks/store/page-wire).
      let at = where.length == 1 ? where[0] : undefined
      let asked = typeof q == 'string' ? lined(line) : line
      let one = said && at && at.app.store != META_STORE && exactIds(asked)
        ? asked
        : await byName(
          said && at
            ? {
              get: (eids, comps) =>
                stores().composed(ctx.env, [at], eids, {
                  want: comps ? new Set(comps) : null,
                }),
            }
            : self,
          asked,
        )
      if (at) ctx.activityApp?.(at.app)
      try {
        let answer = at
          ? await lent.queried(
            ctx.env,
            at.space,
            at.app,
            at.who,
            one,
            false,
            at.headers,
          )
          : await stores().read(ctx.env, where, whole(one))
        return { answer, reduced: !!aggregate(parse(one)) }
      } catch (thrown) {
        let location = at && `${at.space.slug}/${at.app.slug}`
        let vocabulary: Promise<Vocab> | undefined
        let vocabOf = () =>
          vocabulary ??= location == META_STORE
            ? Promise.resolve(words().platformVocab())
            : spoken(ctx, where)
        // The store's forms for a property named alone, nearest the query
        // first: the line as the caller wrote it is only seen on this side.
        let alone = thrown instanceof Error && thrown.name == 'Unknown' &&
            'prop' in thrown && typeof thrown.prop == 'string' &&
            thrown.message.startsWith(`.${thrown.prop} is a property,`)
          ? thrown.prop
          : undefined
        let e = alone
          ? new Unknown(
            alone,
            nearestFirst(await vocabOf(), one, (thrown as Error).message),
          )
          : thrown
        let hint = await queryRefusal(
          e,
          one,
          location,
          false,
          words().operatorDoc,
        )
        let word = e instanceof Error && e.name == 'Unknown' &&
          missingComponent(e.message)
        let elsewhere = !hint && word && words().wordAdvice(word)
        if (!hint && word) {
          let draft = await draftFor(ctx, where)
          let detail = draft?.says(word)
          // A word the draft declares is the app's own, whatever else has it.
          if (elsewhere && !detail?.declared) {
            throw new CallError('Unknown', noComponent(word), elsewhere)
          }
          if (draft && detail) {
            throw new CallError('Unknown', draft.summary(detail), detail)
          }
        }
        if (
          hint?.corrections !== false && e instanceof Error &&
          e.name == 'Unknown' && 'prop' in e
        ) {
          let path = e.prop
          if (
            typeof path == 'string' &&
            (!hint && (at || path.includes('.')) ||
              at && e.message.startsWith(`.${path} is a property,`))
          ) {
            let vocab = await vocabOf()
            let property = queryProperty(vocab, path, one, location)
            let message = hint?.detail ??
              (property
                ? refusalWords(
                  `unknown property: ${path} — `,
                  property.detail ?? property.message,
                )
                : 'commands' in e && Array.isArray(e.commands)
                ? { text: e.message, commands: e.commands }
                : e.message)
            let fixes = corrections(
              vocab,
              one,
              property?.from ?? path,
              property,
            )
            if (fixes.length && (!hint || fixes.length <= 3)) {
              let lines = fixes.slice(0, 3).map((q) =>
                JSON.stringify(
                  said ? conjoin(q, `.in=${said}`) : q,
                )
              )
              throw new CallError(
                e.name,
                message,
                `Try q: ${lines.join(' or ')}.`,
              )
            }
            if (!hint && path.includes('.')) {
              let component = path.split('.')[0]
              let app = said ?? location
              throw new CallError(
                e.name,
                message,
                refusalWords(
                  'List the declared properties with ',
                  commandRef('graph_schema', {
                    component,
                    ...(app && { app }),
                  }),
                  ', then use one of those property names in the original query.',
                ),
              )
            }
          }
        }
        if (hint) {
          throw refuse(hint.code ?? 'arguments', hint.detail)
        }
        throw e
      }
    }
    let rows = async (q: Query): Promise<Row[]> => {
      let { answer, reduced } = await fresh(() => asked(q))
      return reduced ? unreduced(answer as Reduced) : answer as Row[]
    }
    // A reduction has no members to list, so a read of one lists none, as a
    // store's own read of it does.
    let bundles = async (q: Query): Promise<Bundle[]> => {
      let { answer, reduced } = await fresh(() => asked(q))
      return reduced ? [] : answer as Bundle[]
    }
    let tx: Tx = {
      read: bundles,
      get: (eids, comps) =>
        fresh(() =>
          stores().composed(ctx.env, reach, eids, {
            want: comps ? new Set(comps) : null,
          })
        ) as unknown as Promise<Bundle[]>,
      patch: nope('transaction'),
      remove: nope('transaction'),
      revive: nope('transaction'),
    }
    self = {
      // Each store is asked its own line, so a batch is joined here.
      apart: true,
      trash: (eids, page) =>
        fresh(() => stores().trashed(ctx.env, reach, eids, page)),
      install: () => {},
      read: bundles,
      rows,
      get: tx.get,
      tx: (body) => body(tx) as never,
    }
    return self
  }

  // Every reachable app's `vocab.json`, merged over the core documents. First
  // declaration wins, which is where a word lives (T-32728): two apps in two
  // spaces may each home one word, and then one name means two things (reach.ts
  // `apartIn`), and the first declarer is the word here, the same rule the
  // space's own union loads by. The platform declares first: an app that held a
  // word before the platform said it keeps it in its own store (vocab.ts
  // `beneath`), and here the word is the platform's. Each store still decides
  // what it takes: a write routes each component to the store that declares it
  // (@yaks/reach `written`).
  let spokenBy = new WeakMap<object, Map<string, Vocab>>()

  let spoken = (ctx: C, reach: Reach[]): Promise<Vocab> => {
    let apps = ranked(reach, (r) => r.app).filter((r) =>
      r.app.store != META_STORE
    )
    let key = JSON.stringify(apps.map(({ app, space }) => [
      space.store,
      app.store,
      app.source,
      releaseOf(app),
    ]))
    let bucket = ctx.env.BLOBS
    let kept = spokenBy.get(bucket)
    if (!kept) spokenBy.set(bucket, kept = new Map())
    return sharing(kept, key, () => speaking(ctx, apps), 32)
  }

  // A draft that cannot be read leaves the live vocabulary's answer standing.
  let draftFor = (ctx: C, where: Reach[]): Promise<Unreleased | undefined> =>
    unreleased(where, (target) => lent.draftVocab(ctx, target))
      .catch((error) => {
        caught(error, { request: 'read draft vocabulary' })
        return undefined
      })

  let draftNames = async (
    ctx: C,
    where: Reach[],
    names: string[],
  ): Promise<DraftedNames | undefined> => {
    let draft = await draftFor(ctx, where)
    let said = names.flatMap((name) => {
      let says = draft?.says(name)
      return says ? [{ name, says }] : []
    })
    if (!draft || !said.length) return
    let found = said.filter(({ says }) => says.declared).map((s) => s.name)
    if (!found.length || !draft.doc || !draft.release) {
      return { detail: said[0].says }
    }
    let live = ranked(where, (r) => r.app).filter((r) =>
      r.app.store != META_STORE
    )
    return {
      vocab: await speaking(ctx, live, draft.doc),
      note: `Not released yet: ${found.join(', ')}. Only the draft declares ` +
        `${found.length == 1 ? 'it' : 'them'}. Release with ` +
        `${draft.release.text} before querying or writing live rows.`,
    }
  }

  // `draft` adds the words an unreleased manifest declares beneath the live ones.
  let speaking = async (
    ctx: C,
    apps: Reach[],
    draft?: VocabDoc,
  ): Promise<Vocab> => {
    // Each store's words as the document it keeps, read once per request
    // (store-reach.ts `vocabAt`): the roster already asked for them (@yaks/connector/app-roster
    // `kindsOf`).
    // The directory's vocabulary belongs to the directory, not an app's
    // declaration; the store applies its own vocabulary to the query.
    await lent.declarationsFor(ctx.env, apps, ctx.person || undefined)
    let said = await Promise.all(
      apps.map((r) => stores().vocabAt(ctx.env, r.space, r.app)),
    )
    if (draft) said.push(draft)
    let defs: Record<string, PropSchema> = {}
    let kinds: Record<string, KindDecl> = {}
    let core = words().appVocab()
    for (let one of said) {
      for (let [name, schema] of Object.entries(one.$defs ?? {})) {
        if (!defs[name] && !core.def(name)) defs[name] = schema
      }
      // The kinds an app names, which the roster lists to the agent (@yaks/connector/app-roster
      // `kindsOf`), are words of the reach too.
      for (let [name, kind] of Object.entries(one.kinds ?? {})) {
        if (!kinds[name] && !core.kind(name)) kinds[name] = kind
      }
    }
    // And the words their `"platform"` dependencies lend (vocab.ts `lent`),
    // beneath every app's own.
    let packages = [...new Set(said.flatMap(packagesOf))].sort()
    return words().appVocab({
      $defs: defs,
      ...Object.keys(kinds).length ? { kinds } : {},
      ...packages.length ? { packages } : {},
    })
  }

  // The batch as applied, as `graph_apply` promises it: one bundle per entity,
  // each minted under an alias carrying the name the batch called it by — which
  // is how a caller matches the id it just minted to the word it asked for.
  //
  // Each store composed its own answer (@yaks/graph `composed`), and an entity
  // spanning apps was answered once per store it landed in (@yaks/reach `written`);
  // composing the parts is what makes that one entity again. The alias is put on
  // after, because this door minted the aliases itself before the batch was
  // split, so no store ever saw one.
  let aliased = (
    out: { bundles: Bundle[]; aliases: Record<string, string> },
  ): Bundle[] => {
    let named = new Map(
      Object.entries(out.aliases).map(([alias, eid]) => [eid, alias]),
    )
    return perEntity(out.bundles).map((b) =>
      named.has(b.entity.eid) ? { $alias: named.get(b.entity.eid), ...b } : b
    )
  }

  // Which app a write goes in, when nothing else can say. A word's HOME decides
  // most of it (@yaks/reach `routed`) — the app that declared the component owns
  // the write, and a shared word rides with the app's own words beside it — but
  // a brand-new entity wearing nothing but shared words has no home to go to,
  // and then somebody has to name one.
  //
  // It is said on the bundle, `$app`, beside the other `$` words the wire
  // already carries, rather than as an argument to the tool: which store a
  // component lives in is a fact about the entity, which is what a read answers
  // in `_stores`. One batch names one app, because one batch is one write.
  //
  // `$actor` comes off here too. @yaks/api signs every batch with the identity
  // the door authenticated, which is how a graph in this process learns who
  // wrote — but a write across the hop says it the way the stores already
  // listen for it, as the vouch on the request (session.ts `titling`), and a
  // store handed a component it never planted refuses the batch.
  let aimed = async (ctx: C, reach: Reach[], batch: Bundle[]) => {
    let slugs = new Set<string>()
    let space: string | undefined
    let said = batch.map((e) => {
      let { $app: at, $actor: _, [writeSpace]: scoped, ...rest } = e as
        & Record<string, unknown>
        & { [writeSpace]?: string }
      space ??= scoped
      if (typeof at == 'string' && at) slugs.add(at)
      return rest as Bundle
    })
    if (slugs.size > 1) {
      throw refuse(
        'arguments',
        `$app names ${[...slugs].join(' and ')} — one batch goes in one app`,
      )
    }
    let [slug] = [...slugs]
    return {
      batch: said,
      space,
      where: slug ? await named(ctx, slug, true, reach) : undefined,
    }
  }

  /** Ranked search over everything in reach, as the package's `search` seam:
   * of the stores in reach, only those whose lexicon admits the words
   * (./lexicons.ts). */
  let searching = (ctx: C, reach: Reach[]): Search => async (words, opts) => {
    let q = `${encodeURIComponent(words)}&limit=${opts?.limit ?? 20}`
    let some = await lent.narrowed(ctx.env, reach, words)
    if (!some.length) return []
    let hits = await stores().read(ctx.env, some, whole(lined(q)))
    return Array.isArray(hits) ? hits as Bundle[] : []
  }

  // The reach as a text edit naming no app reads it. A patch to rows no app
  // holds is written to the store beside the apps that does (@yaks/reach
  // `routed`), so what it changes is read there too: read from the apps alone,
  // the text is absent, and an append would replace it.
  let beside = (ctx: C, reach: Reach[], host: Graph, space?: string): Graph => {
    let fresh = renewing(ctx, reach)
    let outside = async (ids: string[]): Promise<Bundle[]> => {
      if (!lent.outside || !ids.length) return []
      return await fresh(async () => {
        let member = await lent.outside!(ctx, ids, space)
        return member
          ? await member.read(line`.entity.eid=${ids}&*`) as Bundle[]
          : []
      })
    }
    let unheld = (rows: Bundle[], ids: string[]) =>
      ids.filter((id) => !rows.some(answers(id)))
    return {
      ...host,
      get: async (eids, comps) => {
        let rows = await host.get(eids, comps)
        return [...rows, ...await outside(unheld(rows, eids))]
      },
      // A number is its own store's, so the store beside says whose it is.
      address: async (ids) => {
        let at = new Map(await host.address(ids))
        let left = ids.filter((id) => !at.has(id) && !minted(id))
        if (!left.length) return at
        left = unheld(await host.get(left), left)
        let rows = await outside(left)
        for (let id of left) {
          let row = rows.find(answers(id))
          if (row) at.set(id, row.entity.eid)
        }
        return at
      },
    }
  }

  /**
   * What the connector lists for a signed-in caller, as @yaks/mcp `listing`
   * options over their reach: the generic tier with each component's guide
   * page, the way back from a delete and the `.in=` clause, and the platform's
   * verbs on the graph. The connector's door and the Operator list the same.
   */
  let connected = (ctx: C, reach: Reach[], graph: Graph) => ({
    graph,
    core: lent.core(
      ctx,
      {
        vocab: graph.vocab,
        search: searching(ctx, reach),
        restore: async (groups) =>
          stores().restore(
            ctx.env,
            groups,
            await lent.titling(ctx.dir, ctx.person),
          ),
        guide: (comp) => lent.page(comp, ctx.env),
        aim: lent.guide().aim,
        undo: lent.guide().undo,
        narrow: lent.guide().narrow,
        queryGuide: hostUrl(ctx.env, QUERY_GUIDE),
      },
      async (slug) =>
        reach.find((r) =>
          r.who.guest && (r.space.slug == slug || r.space.eid == slug)
        )?.space ??
          (await lent.inSpace(ctx, { space: slug }, false, true)).space,
      (space) => spoken(ctx, reach.filter((r) => r.space.eid == space)),
      async (app) => {
        let target = await named(ctx, app, false, reach)
        return app == META_STORE
          ? words().platformVocab()
          : spoken(ctx, [target])
      },
      async (host, app, space) => {
        if (!app) return beside(ctx, reach, host, space)
        let target = await named(ctx, app, true, reach)
        let { scope } = inWriteSpace(reach, target)
        let fresh = renewing(ctx, scope, async () => {
          let now = await lent.inReach(ctx)
          let selected = await named(ctx, app, true, now)
          return inWriteSpace(now, selected).scope
        })
        let storage = held(ctx, scope, fresh)
        return {
          ...host,
          get: storage.get,
          address: (ids) => reached(detached(storage), host.vocab, ids),
        }
      },
      async (names, app, space) =>
        draftNames(
          ctx,
          app
            ? [await named(ctx, app, false, reach)]
            : reach.filter((r) => !space || r.space.eid == space),
          names,
        ),
    ),
    search: searching(ctx, reach),
    // Where a component is documented at length, so graph_schema hands over the
    // page beside the properties (guide.ts `pageFor`).
    guide: (comp: string) => lent.page(comp, ctx.env),
    // The way back out of a delete here, which the generic tier could not know:
    // a store is not a place a mistake is final (recover.ts, T-34509).
    undo: lent.guide().undo,
    // How a read narrows to one app, which the query grammar cannot say: `.in=`
    // is the platform's clause (`scope`). Signed out there is no reach to
    // narrow, so the anonymous server (@yaks/connector/connector-door) says nothing of it.
    narrow: lent.guide().narrow,
  })

  /**
   * A Store refuses a call whose directory revision a later directory write
   * superseded, before it does anything with it, so the caller is asked again
   * from a fresh view of its reach: standing is read anew, never carried over.
   * A batch that may have committed in some of its stores is not asked again.
   */
  let renewing =
    (ctx: C, reach: Reach[], again = () => lent.inReach(ctx)) =>
    async <T>(run: () => Promise<T>): Promise<T> => {
      for (let attempt = 0;; attempt++) {
        try {
          return await run()
        } catch (e) {
          if (
            !ctx.reopen || attempt >= 2 || !lent.unavailable(e) ||
            (e as { partial?: boolean }).partial
          ) throw e
          let caller: Composing<E> = ctx
          caller.dir = ctx.reopen()
          let now = await elapsed('renew_wait', again, 'reach')
          reach.splice(0, reach.length, ...now)
        }
      }
    }

  /**
   * A batch written across the caller's reach (store-reach.ts `written`): aimed at the
   * app its `$app` names, kept to a space the caller chose, and each component
   * routed to its word's home. `headers` ride beside the caller's own, such as
   * the write's idempotency key. Answers the bundles applied, each minted alias
   * said on its bundle.
   */
  let reachWrite = async (
    ctx: C,
    reach: Reach[],
    bundles: Bundle[],
    check = false,
    headers: Record<string, string> = {},
    unread?: (rows: number) => void,
  ) => {
    let asked = (Array.isArray(bundles) ? bundles : [bundles]) as Bundle[]
    let { batch, space, where } = await aimed(ctx, reach, asked)
    let { scope, one } = where ? inWriteSpace(reach, where) : {
      scope: space ? reach.filter((r) => r.space.eid == space) : reach,
      one: undefined,
    }
    let out = await stores().written(
      ctx.env,
      scope,
      one,
      batch,
      { ...await lent.titling(ctx.dir, ctx.person), ...headers },
      check,
      async () => (await lent.defaultSpace(ctx))?.slug,
      lent.outside && ((ids) => lent.outside!(ctx, ids, space)),
    )
    if (ctx.activityApp) {
      let places = new Set(out.where.split(' and '))
      for (let target of scope) {
        if (places.has(at(target))) ctx.activityApp(target.app)
      }
    }
    if (out.unread) unread?.(out.unread)
    return aliased(out)
  }

  /**
   * The caller's reach as one graph: every app they can read, asked together and
   * answered as one bundle per entity, with the platform's tools on it.
   *
   * A write routes each component to the app that declares it (reach.ts
   * `written`), which is what an entity spanning apps means — so `graph_apply`
   * needs no app named and never had one to name here.
   */
  let reaching = async (
    ctx: C,
    reach: Reach[],
  ): Promise<Graph> => {
    let vocab = await spoken(ctx, reach)
    let fresh = renewing(ctx, reach)
    let storage = held(ctx, reach, fresh)
    // The post room is a person's own mailbox work (@yaks/mail/list-tool), and it is
    // listed for everybody: a caller who has not signed in has no letters to
    // list, and hears that as the sign-in challenge rather than as a tool that
    // is not there. One roster, one order, whoever is asking (`platform`,
    // T-34541).
    let plugins = [...lent.plugins(ctx), edges(vocab)]
    let writing = (bundles: Bundle[], opts?: ApplyOpts, admission = false) => {
      applyOptions(opts, admission)
      return fresh(() => writes(bundles, opts))
    }
    let writes = async (bundles: Bundle[], opts?: ApplyOpts) => {
      let unread = 0
      let out = await reachWrite(
        ctx,
        reach,
        bundles,
        opts?.check === true,
        {},
        (rows) => unread = rows,
      )
      return counted(out, unread)
    }
    let self: Graph = {
      vocab,
      in: (ns, reader) => views(ns, reader),
      extend: () => false,
      worn: () => false,
      revision: (comp) => storage.revision?.(comp),
      storage,
      outside: detached(storage),
      plugins,
      use: (p) => (plugins.push(p), self),
      install: () => {},
      rewrites: () => false,
      scope: (opts = {}) => opts,
      // Each reached store owns its answer hooks; this composition addresses
      // queries but does not reinterpret bundles already answered by a store.
      ask: (q) => addressing(vocab)(q, self.address),
      answer: (bundles) => bundles,
      view: () => null,
      read: (q) => storage.read(q),
      rows: (q) => storage.rows(q),
      get: (eids, comps) => {
        if (!ctx.activityApp) return storage.get(eids, comps)
        return fresh(async () => {
          let { bundles, sources } = await stores().located(
            ctx.env,
            reach,
            eids,
            {
              want: comps ? new Set(comps) : null,
            },
          )
          for (let target of reach) {
            if (sources.has(at(target))) ctx.activityApp?.(target.app)
          }
          return bundles
        })
      },
      // A name or a short handle where an eid goes (`reached`). Both are reads,
      // so they work here as they do inside a store: `get` and `read` fan across
      // the reach, and whichever store this caller can see that holds it answers.
      address: (ids) => reached(detached(storage), vocab, ids),
      named: (ids) => reached(detached(storage), vocab, ids, true),
      // Each reached store keeps its prose as it composes it to.
      prose: (texts) => texts,
      apply: writing,
      admit: (bundles, opts) =>
        writing(bundles, { ...opts, check: true }, true),
      // Each reached store books its own bookkeeping; none is this one's.
      book: () => {
        throw new Refused('a reach holds no bookkeeping of its own to book')
      },
    }
    let views = namespaceViews(self)
    return self
  }

  return { named, searching, connected, renewing, reachWrite, reaching }
}
