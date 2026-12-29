/** @jsxImportSource react */
// Browse supplies the inspector's views with the same held queries, page
// graph and navigation as every other app view. The readings stay in inspect;
// this is only the app's host adapter, not a second inspector or registry.
import { createElement as h, type ReactNode, useMemo } from 'react'
import { contributed } from '@yaks/render'
import { define, prepared, resolve } from '@yaks/render'
import { signal } from '@preact/signals-core'
import { useObserved } from '@yaks/ux'
import { Notice } from '@yaks/ui'
import { useDerived } from './read.ts'
import { useCut } from './useQuery.ts'
import { usePast } from '../past.ts'
import { parse } from '@yaks/query'
import { all, Past, schemaPages } from '@yaks/inspect'
import { inspectViews as memoryViews } from '@yaks/memory/views'
import {
  conversationViews,
  inspectViews as sessionViews,
} from '@yaks/session/views'
import { EntryPage } from '@yaks/session/inspect'
import { inspectViews as taskViews } from '@yaks/task/views'
import type { Answer, Ask, Asks, Bundle, Io } from '@yaks/inspect'
import {
  aggRead,
  apply,
  ent,
  type Hold,
  owner,
  queryEids,
  querySubscription,
  retrySubscription,
  row,
  subscriptionState,
  useHold,
} from '../live.ts'
import { parseQuery, type Pred, resolveRefs } from '../query.ts'
import { findEid } from '../live.ts'
import { EID, idIn, idOf, kindOf, vocab } from '../types.ts'
import { entityPath, searchPath } from '../url.ts'
import {
  bundle,
  type Entry,
  extend,
  named,
  registry,
  renderView,
} from './registry.ts'
import { front } from './fields.tsx'
import { ago } from './Stamp.tsx'
import { navigate } from './nav.tsx'
import {
  type Aside,
  type Home,
  type Offer,
  offerPlaces,
  type Pinned,
} from './offers.ts'
import { learnGlyphs } from './icons.tsx'
import { Fault } from './Fault.tsx'
import type { IconNode } from 'lucide'

let held = (eid: string): Bundle | undefined =>
  row(eid).value ? bundle(ent(eid)) : undefined

// An entity's page: by the id it displays, or, for a deleted entity the page
// knows only by the id it was named by (`M-4446`), by that id.
export let pathOf = (eid: string) =>
  entityPath(row(eid).value || EID.test(eid) ? idOf(ent(eid)) : eid)

let AGGREGATES = ['count', 'tally', 'distinct']

// One ask, read: its line, whether it is an aggregate, and its predicates.
type Plan = {
  line: string
  once: boolean
  typed: boolean
  agg: boolean
  preds?: Pred[]
  error?: string
}
let plan = (a: Ask): Plan => {
  let line = typeof a == 'string' ? a : a.query
  let once = typeof a != 'string' && !!a.once
  let typed = typeof a != 'string' && !!a.typed
  try {
    let agg = parse(line).clauses.some((c) => AGGREGATES.includes(c.kind))
    return {
      line,
      once,
      typed,
      agg,
      preds: agg ? undefined : resolveRefs(parseQuery(line), findEid),
    }
  } catch (e) {
    return { line, once, typed, agg: false, error: String(e) }
  }
}

let aggName = (p: Plan) => `inspect:${p.once ? 'once' : 'live'}:${p.line}`

// What an ask holds while its view is mounted.
let hold = (p: Plan): Hold | undefined =>
  p.error
    ? undefined
    : p.agg
    ? { agg: aggName(p), line: p.line, once: p.once, typed: p.typed }
    : { query: p.preds!, source: p.line, typed: p.typed }

// What an ask's answer is now: read in the render, so a new answer paints.
let answer = (p: Plan): Answer => {
  if (p.error) return { rows: [], ready: true, error: p.error }
  if (p.agg) {
    let name = aggName(p)
    let state = subscriptionState(name)
    let got = aggRead(name)
    let map = got?.map ?? {}
    let failed = state.status == 'failed' ? state.reason : undefined
    return {
      rows: [],
      ready: !!got?.live,
      error: failed,
      count: got?.live && /\.count\b/.test(p.line) ? map[''] ?? 0 : undefined,
      tally: got?.live && !/\.count\b/.test(p.line) ? map : undefined,
    }
  }
  let read = querySubscription(p.preds!, p.line)
  let state = read?.state
  // Local membership can name a row loaded by a narrower projection. Only
  // this query's answer establishes that its requested fields arrived.
  let rows = state && state.status != 'ready'
    ? []
    : queryEids(p.preds!).value.map(held)
      .filter((b): b is Bundle => !!b)
  return {
    rows,
    ready: !state || state.status == 'ready',
    ...state?.status == 'failed'
      ? { error: state.reason, retry: () => retrySubscription(read!.sub) }
      : {},
  }
}

let useAnswers = (asks: Asks): Record<string, Answer> => {
  let key = JSON.stringify(asks)
  let plans = useMemo(
    () => Object.entries(asks).map(([name, a]) => [name, plan(a)] as const),
    [key],
  )
  useHold(...plans.map(([, p]) => hold(p)))
  return useDerived(
    () => Object.fromEntries(plans.map(([name, p]) => [name, answer(p)])),
    [plans],
  )
}

// Updates to the inspector's page graph wake the views mounted over it.
let turn = signal(0)
front.watch('.inspector|.table|.Disclosure').subscribe(() => turn.value++)

export let inspectIo: Io = {
  vocab,
  ask: useAnswers,
  edits: typeof Deno == 'undefined',
  apply: async (bs) => {
    await apply(bs)
  },
  get: (eid) => row(eid).value ? bundle(ent(eid)) : undefined,
  link: (eid) => pathOf(eid),
  // An old version is its entity's page as of a transaction (App.tsx `?at=`).
  past: (eid, tx) => `${pathOf(eid)}?at=${tx}`,
  find: searchPath,
  go: (href) => navigate(href),
  id: (b) => idIn(b.entity.eid, b),
  kind: kindOf,
  name: named,
  person: () => useObserved(owner),
  when: ago,
  state: front.ent,
  set: (bs) => {
    void Promise.resolve(front.mutate(bs)).then(() => turn.value++)
  },
  show: (b, view, ctx = {}) => {
    let e = ent(b.entity.eid)
    let supplied = { ...e, ...b, eid: b.entity.eid, entity: b.entity }
    return renderView(supplied as import('../types.ts').Ent, view, ctx)
  },
  can: (b, view) => !!resolve(registry, b, view, vocab),
}

/** The inspector's doors, for a component of the app's own that reads what
 * a view on its page keeps in the page graph: a hook. */
export let useInspectIo = (): Io => {
  useObserved(turn)
  return inspectIo
}

// The app's registry selects the inspector's parts too: a package's more
// specific reading wins, and io.show comes back through this same registry.
export let adaptViews = (views: import('@yaks/inspect').View[]): Entry[] =>
  views
    .filter((r) => r.view != 'Inspect.Reference.Inline')
    .map((r) => ({
      ...r,
      Render: ({ e, ...ctx }) => {
        useObserved(turn)
        let b = bundle(e)
        let got = useAnswers(r.asks?.(b, inspectIo, ctx) ?? {})
        return h(r.Render, { e: b, io: inspectIo, ctx, got })
      },
    }))

export let inspectViews: Entry[] = adaptViews([
  ...await memoryViews(),
  ...await sessionViews(),
  ...await conversationViews(),
  ...await taskViews(),
  ...all,
].filter((r) =>
  (r.view != 'Inspect.Page' || schemaPages.includes(r) ||
    r.Render == EntryPage) &&
  r.view != 'Inspect.Reference.Inline'
))

// Query and map pages are chosen by the same registry as entity pages. The
// temporary bundle identifies the page; its query is caller context, not data
// written into the server graph.
let PageBody = (
  { view, eid = `browse-page:${view}`, ...ctx }: {
    view: string
    eid?: string
    query?: string
    columns?: string[]
    choose?: (columns: string[]) => void
    kept?: boolean
  },
) => {
  let entry = resolve(registry, { entity: { eid } }, view, vocab)
  return entry?.view == view && 'Render' in entry
    ? h(entry.Render, {
      e: {
        eid,
        entity: { eid },
        num: 0,
        kind: 'entity',
        refs: [],
        kids: [],
      } as import('../types.ts').Ent,
      ...ctx,
    })
    : null
}

export let PagePart = (props: Parameters<typeof PageBody>[0]) => (
  <Fault key={props.eid ?? props.view} place={props.view}>
    <PageBody {...props} />
  </Fault>
)

/** An entity as it was just after a transaction (`at`), or, without one, a
 * deleted entity as it was last: @yaks/inspect's `Past`, through the app's
 * doors. `eid` is the entity's eid, or the id a deleted one was named by. */
export let PastPage = (
  { eid, id, at, lost }: {
    eid: string
    id: string
    at?: string
    lost: import('preact').JSX.Element
  },
) => {
  let answer = usePast(eid, at)
  return h(Past, {
    e: held(eid) ?? { entity: { eid } },
    io: inspectIo,
    id,
    at,
    lost,
    answer,
  })
}

export let InspectPage = (
  { query, map, columns, choose, kept }: {
    query?: string
    map?: boolean
    columns?: string[]
    choose?: (columns: string[]) => void
    kept?: boolean
  },
) => {
  let cut = useCut(query ?? '')
  return (
    <>
      {cut && <Notice role='status'>{cut}</Notice>}
      <PagePart
        view={map ? 'Inspect.Map' : 'Inspect.Query'}
        eid={map ? 'browse-map' : `browse-query:${query}`}
        query={query}
        columns={columns}
        choose={choose}
        kept={kept}
      />
    </>
  )
}

/** What a package's `./views` facet offers the app: its renderers, its
 * inspector views, the pages it lists in the sidebar, the owner's home page,
 * tabs on what its views draw, the kinds people make by hand, and the glyphs
 * those wear. */
export type Facet = {
  package?: string
  views?: import('@yaks/render').Registry<
    Entry | import('@yaks/inspect').View
  >
  componentViews?:
    | import('@yaks/render').Registry<Entry>
    | (() =>
      | import('@yaks/render').Registry<Entry>
      | Promise<import('@yaks/render').Registry<Entry>>)
  inspectViews?:
    | import('@yaks/inspect').View[]
    | (() =>
      | import('@yaks/inspect').View[]
      | Promise<import('@yaks/inspect').View[]>)
  places?: import('@yaks/dashboard/places').Item[]
  aside?: Aside
  home?: Home
  tabs?: Offer[]
  pinned?: Pinned
  makes?: import('@yaks/ui/SideNav').Makes[]
  ranking?: string
  icons?: Record<string, IconNode>
}

/** Merge configured contributions without registering query-backed views as
 * native components. The same entry may be offered under both facet exports;
 * it is mounted once, through the query adapter. */
export let contributedViews = async (facets: Facet[]): Promise<Entry[]> =>
  (await Promise.all(facets.map(async (f) => {
    let views = typeof f.inspectViews == 'function'
      ? await f.inspectViews()
      : f.inspectViews ?? []
    let components = typeof f.componentViews == 'function'
      ? await f.componentViews()
      : f.componentViews
    let adapted = new Set<unknown>(views)
    let entries = [
      ...adaptViews(views),
      ...[...f.views?.renderers ?? [], ...components?.renderers ?? []].filter((
        r,
      ): r is Entry => !adapted.has(r)),
    ]
    return (await prepared(
      define(f.package ? contributed(f.package, entries) : entries),
    )).renderers
  }))).flat()

/** Take in what the configured packages offer, before the app paints: their
 * views, places, home page, tabs and glyphs. Every door does this the
 * same way, once. The function returned puts back the views and places they
 * displaced, so a test that takes a package in leaves the app as it found it
 * (the glyphs it learned stay). */
export let contribute = async (facets: Facet[]): Promise<() => void> => {
  let dropViews = extend(await contributedViews(facets))
  let dropPlaces = offerPlaces({
    home: facets.find((f) => f.home)?.home,
    tabs: facets.flatMap((f) => f.tabs ?? []),
    places: facets.flatMap((f) => f.places ?? []),
    aside: facets.find((f) => f.aside)?.aside,
    pinned: facets.flatMap((f) => f.pinned ? [f.pinned] : []),
    makes: facets.flatMap((f) => f.makes ?? []),
    ranking: facets.find((f) => f.ranking)?.ranking,
  })
  for (let f of facets) learnGlyphs(f.icons ?? {})
  return () => {
    dropPlaces()
    dropViews()
  }
}

/** What waits at an offered place for an entity, as `children` says it; none
 * while nothing does or it is still unknown, unless `always`, which says 0
 * then. */
export let Waiting = (
  { offer, eid, always, children }: {
    offer: Pick<Offer, 'waiting'>
    eid: string
    always?: boolean
    children: (n: number) => ReactNode
  },
) => {
  // `waiting` is a hook (it asks through `io`), so it is called here in the
  // render and never inside a computed.
  let e = useDerived(() => bundle(ent(eid)), [eid])
  let n = offer.waiting?.(e, inspectIo)
  return n || always ? <>{children(n ?? 0)}</> : null
}
