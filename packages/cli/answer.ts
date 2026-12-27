// Portable answer rendering over the same views in a page or a terminal.
// Terminal painting and interactive presentation live in ./terminal.ts.
//
// The views are every configured plugin's `./views`, then @yaks/tools' (the
// host always carries its `content`), then the generic ones any entity has
// (@yaks/render/views). A server names no plugins, so its answers get the last
// two. An answer is a `Tile` per entity, one line apiece, whatever its length:
// a list of one is still a list, and a write says what it changed in a line.
// Only a tool that declares its answer a `page` (`graph show`, `mail show`)
// has a lone entity shown whole, as its `Page`, beside the links and comments
// the page asks for itself, since a tool answers only what it was asked.
//
// A terminal can hold more than a printout: a plugin's `./tui` exports views
// that are Preact components of their own — the harness's session, which is
// the whole interactive app — and those come first when the answer is held.
// They are never printed, because a component is not text.

import type { Bundle } from '@yaks/graph'
import { type Built, joined as among, type Line, line, sub } from '@yaks/query'
import { human, idOf, short } from '@yaks/id'
import { homeOf } from '@yaks/reach/home'
import { movedTo } from '@yaks/reach/moved'
import {
  contributed,
  define,
  type H,
  needsIn,
  prepared,
  type Registry,
  type RenderContext,
  type Renderer,
  resolve,
  type Selection,
} from '@yaks/render'
import type { ComponentRenderer } from '@yaks/react'
import { names, reversed } from '@yaks/edge/vocab'
import { type Node, plain, safe, tree } from '@yaks/text'
import type { Vocab } from '@yaks/vocab/runtime'
import { type Related, type Shown, views as generic } from '@yaks/render/views'
import type { AnatomyObserver } from '@yaks/code/anatomy'
import { relative } from '@yaks/ui/relative'

/** A terminal a held answer is drawn on: its width and how to write to it. */
export type Tty = { columns: number; write: (text: string) => void }

/** What one plugin's `./views` module offers a registry. */
export type ViewFacet = {
  views?: Registry
  inspectViews?: unknown
  componentViews?:
    | Selection<ComponentRenderer>
    | (() =>
      | Selection<ComponentRenderer>
      | Promise<Selection<ComponentRenderer>>)
}
/** How one plugin's `./views` becomes a module: config.ts `pluginViews` for
 * the plugins a config names, or modules a caller hands over inline. `warm`
 * readies several at once before they are asked for one by one. */
export type Views = ((plugin: string) => Promise<ViewFacet | null>) & {
  warm?: (plugins: string[]) => Promise<unknown>
}

type Part = { id: string; speaker?: string; snippet: string }

type Hit = {
  kind: string
  title?: string
  snippet: string
  source: 'text' | 'meaning' | 'both'
  /** the parts of this row the search matched (a session's entries) */
  parts?: Part[]
  /** the entity a call just made that this one may be a twin of */
  near?: string
  /** the entity a call just made that this one is a related resource of */
  related?: string
  /** the entity a call just made that this one was said or decided before
   * on, and the name of who said it */
  said?: string
  by?: string
  status?: string
}

let partOf = (p: unknown): Part | null =>
  p && typeof p == 'object' && 'id' in p && typeof p.id == 'string' &&
    'snippet' in p && typeof p.snippet == 'string'
    ? {
      id: p.id,
      snippet: p.snippet,
      speaker: 'speaker' in p && typeof p.speaker == 'string'
        ? p.speaker
        : undefined,
    }
    : null

let hitOf = (b: Bundle): Hit | null => {
  let h = b.hit
  if (
    !h || typeof h != 'object' || !('kind' in h) ||
    !('snippet' in h) || !('source' in h) ||
    typeof h.kind != 'string' || typeof h.snippet != 'string' ||
    !['text', 'meaning', 'both'].includes(String(h.source))
  ) return null
  return {
    kind: h.kind,
    title: 'title' in h && typeof h.title == 'string' ? h.title : undefined,
    snippet: h.snippet,
    source: h.source == 'text'
      ? 'text'
      : h.source == 'meaning'
      ? 'meaning'
      : 'both',
    parts: 'parts' in h && Array.isArray(h.parts)
      ? h.parts.flatMap((p: unknown) => partOf(p) ?? [])
      : undefined,
    near: 'near' in h && typeof h.near == 'string' ? h.near : undefined,
    related: 'related' in h && typeof h.related == 'string'
      ? h.related
      : undefined,
    said: 'said' in h && typeof h.said == 'string' ? h.said : undefined,
    by: 'by' in h && typeof h.by == 'string' ? h.by : undefined,
    status: 'status' in h && typeof h.status == 'string' ? h.status : undefined,
  }
}

let UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

let excerpt = (text: string): string =>
  safe(
    text.replace(/\s+/g, ' ').replace(
      // deno-lint-ignore no-control-regex -- FTS marks matches with these bytes.
      /\x01([^\x02]*)\x02/g,
      (_match, word: string) => `*${word}*`,
    ),
  ).trim()

let hit = <Node>(
  b: Bundle,
  h: H<Node>,
  ctx: RenderContext<Node>,
): Node => {
  let found = hitOf(b)!
  let s = ctx as Shown<Node>
  let title = safe(found.title ?? '')
  let kind = safe(found.kind)
  let snippet = excerpt(found.snippet)
  return h(
    'span',
    { class: 'SearchHit' },
    found.near
      ? `near ${s.name(found.near)}: `
      : found.related
      ? `related to ${s.name(found.related)}: `
      : found.said
      ? `${safe(found.by ?? 'said')} earlier, on ${s.name(found.said)}: `
      : '',
    s.id(b),
    title ? ` ${title}` : '',
    ` · ${kind}`,
    found.status ? ` ${safe(found.status)}` : '',
    found.source == 'meaning' ? ' (meaning)' : '',
    snippet ? ` — ${snippet}` : '',
    ...(found.parts ?? []).flatMap((p) => [
      h('br', {}),
      `    ${UUID.test(p.id) ? short(p.id) : safe(p.id)}${
        p.speaker ? ` ${safe(p.speaker)}` : ''
      } — ${excerpt(p.snippet)}`,
    ]),
  )
}

let search: Renderer = { view: 'Search.Tile', match: true, render: hit }

/** Every view the `yak` command draws with, most knowing first. */
export function registry(
  plugins: string[],
  load: Views,
  observe: AnatomyObserver | undefined,
  components: true,
): Promise<Registry<Renderer | ComponentRenderer>>
export function registry(
  plugins: string[],
  load: Views,
  observe?: AnatomyObserver,
): Promise<Registry>
export async function registry(
  plugins: string[],
  load: Views,
  observe?: AnatomyObserver,
  components = false,
): Promise<Registry<Renderer | ComponentRenderer>> {
  let named = [...new Set([...plugins, '@yaks/tools'])]
  await load.warm?.(named)
  let found = await Promise.all(named.map(async (plugin) => {
    let m = await load(plugin)
    let faces = components
      ? typeof m?.componentViews == 'function'
        ? await m.componentViews()
        : m?.componentViews
      : undefined
    let views = define(contributed(plugin, [
      ...m?.views?.renderers ?? [],
      ...faces?.renderers ?? [],
    ]))
    observe?.({
      package: plugin,
      facet: 'views',
      loaded: m !== null,
      bound: true,
      value: faces ? { ...m, views } : m,
    })
    return views
  }))
  observe?.({
    package: '@yaks/cli',
    facet: 'views',
    loaded: true,
    bound: true,
    value: { views: define([search]) },
  })
  observe?.({
    package: '@yaks/render',
    facet: 'views',
    loaded: true,
    bound: true,
    value: { views: generic },
  })
  let all = define([
    ...found.flatMap((m) => m.renderers),
    search,
    ...generic.renderers,
  ])
  return components ? prepared(all) : all
}

/** What a terminal draws with: portable views, and components of its own. */
export type Held = Selection<Renderer | ComponentRenderer>

/** How one plugin's `./tui` becomes a module. */
export type Tui = (plugin: string) => Promise<{ views?: Held } | null>

/** The views an answer held in the terminal draws with: each plugin's
 * `./tui`, then {@link registry}'s. */
export let terminal = async (
  plugins: string[],
  load: Views,
  held: Tui,
  observe?: AnatomyObserver,
): Promise<Held> => {
  let own = await Promise.all(plugins.map(async (plugin) => {
    let m = await held(plugin)
    observe?.({
      package: plugin,
      facet: 'tui',
      loaded: m !== null,
      bound: true,
      value: m,
    })
    return contributed(plugin, m?.views?.renderers ?? [])
  }))
  return prepared(define([
    ...own.flat(),
    ...(await registry(plugins, load, observe, true)).renderers,
  ]))
}

/** What a drawing has read beyond its answer, and how it asks for more:
 * `answers` holds the rows each query a view asked answered; `eid` and `query`
 * are told of each entity and query a view asked for, so a printout can read
 * them and draw again; `deferred` of a renderer the host must prepare. */
export type Wants = {
  answers?: ReadonlyMap<string, Bundle[]>
  eid?: (eid: string) => void
  query?: (q: string) => void
  deferred?: (renderer: Renderer) => void
}

// What a view cannot know from one bundle, for a terminal: an entity another
// names reads as its id where the answer or `named` holds it, a query a view
// asks answers what `want` holds, nothing links, and a moment reads as a
// browser says it, `5 minutes ago`.
let shown = <Node>(
  vocab: Vocab,
  answer: Bundle[],
  draw: (b: Bundle, view: string, ctx: Shown<Node>) => Node | null,
  named: Bundle[] = [],
  links: Bundle[] = [],
  want: Wants = {},
): Shown<Node> => {
  let demand = want.eid
  // A number is its store's own: one another host gave is shown with that
  // host (`T-12@yaks.app`), so it is never taken for this graph's T-12. One
  // that moved reads as where it is now.
  let homed = (b: Bundle, text: string) => {
    let moved = movedTo(b)
    if (moved) return moved.label
    let at = b.entity.num ? homeOf(b) : undefined
    return at ? `${text}@${at}` : text
  }
  let humanOf = human(vocab)
  let id = (b: Bundle) => homed(b, humanOf(b))
  let idAs = idOf(vocab)
  let held = new Map(
    [...links, ...named, ...answer].map((b) => [b.entity.eid, b]),
  )
  let ctx: Shown<Node> & Pick<RenderContext<Node>, 'needed'> = {
    needed: demand ? (eids) => eids.forEach(demand) : undefined,
    id: (b) => {
      let hit = hitOf(b)
      return hit ? homed(b, idAs({ ...b.entity, kind: hit.kind })) : id(b)
    },
    kind: (b) => hitOf(b)?.kind ?? (vocab.kindOf(b) || 'entity'),
    name: (eid) => {
      demand?.(eid)
      let b = held.get(eid)
      return b ? id(b) : short(eid)
    },
    when: (at) => relative(at),
    show: (b, view) => {
      demand?.(b.entity.eid)
      return draw(b, view, ctx)
    },
    relation: (b) => relationOf(vocab, b),
    get: (eid) => {
      demand?.(eid)
      return held.get(eid)
    },
    query: (q) => {
      let rows = want.answers?.get(q)
      if (!rows) want.query?.(q)
      return rows
    },
    related: (eid, relation) =>
      links.flatMap((b) => {
        let edge = b.edge as { from?: string; to?: string } | undefined
        return b[relation] && edge?.to == eid && edge.from
          ? [held.get(edge.from) ?? { entity: { eid: edge.from } }]
          : []
      }),
  }
  return ctx
}

/** What a tool declared that decides how its answer is drawn: one that is not
 * `readOnly` wrote, so its answer is drawn as its entities now stand
 * ({@link standing}); a `page` tool's lone entity is drawn whole. */
export type Drawn = { readOnly?: boolean; page?: boolean }

// The view each entity of an answer is drawn as: a `Page` for the lone entity
// of an answer drawn as a page, a `Tile` otherwise. A tool's own sentence
// (`$said`: the ids asked for name nothing) is no entity, so it has no page,
// and nothing is asked of the host about what links to it.
export let viewOf = (them: Bundle[], page: boolean): 'Page' | 'Tile' =>
  page && them.length == 1 && them[0].entity.eid[0] != '$' &&
    them[0].$alias != '$said'
    ? 'Page'
    : 'Tile'

// The relation an edge states: the component beside `edge` that the
// vocabulary declares one (@yaks/edge).
let relationOf = (vocab: Vocab, b: Bundle): string | undefined =>
  Object.keys(b).find((c) => vocab.comp(c)?.keywords?.edge != null)

// Every reference one bundle makes, as `[comp, prop, eid]`.
let refsOf = (vocab: Vocab, b: Bundle): [string, string, string][] =>
  Object.entries(b).flatMap(([comp, value]) =>
    comp == 'entity' || !value || typeof value != 'object'
      ? []
      : Object.entries(value).flatMap(([prop, v]) =>
        typeof v == 'string' && vocab.prop(comp, prop)?.category == 'ref'
          ? [[comp, prop, v] as [string, string, string]]
          : []
      )
  )

/** The entities an answer's references point at that the answer does not
 * carry itself: what a printed reference needs looked up to read as `P-19`
 * rather than as its handle. `page` is the eid of the entity drawn whole, if
 * one is; every other is drawn as its `Tile`. */
export let referenced = (
  vocab: Vocab,
  answer: Bundle[],
  views?: Held,
  page?: string,
): string[] => {
  let held = new Set(answer.map((b) => b.entity.eid))
  let out = new Set<string>()
  for (let b of answer) {
    let view = b.entity.eid == page ? 'Page' : 'Tile'
    for (let [, , eid] of refsOf(vocab, b)) if (!held.has(eid)) out.add(eid)
    let chosen = views && resolve(views, b, view, vocab)
    for (let eid of chosen ? needsIn(chosen, b, vocab) : []) {
      if (!held.has(eid)) out.add(eid)
    }
  }
  return [...out]
}

// Links a page leaves out: bookkeeping written about an entity, not a link
// anybody made — the kernel's `references` (text that mentions it) and
// @yaks/dreaming's `recalled` (a session recalled it). `yak graph query
// '.refs=<id>&.references&*'` lists them.
let META = ['references', 'recalled']

// How many of one group a page lists before it only counts the rest, and how
// many links it asks for at all: an actor's page could name thousands.
let MOST = 10
let ENOUGH = 100

/** What a page draws beside an entity: the links it is in and the comments
 * aimed at it. A tool answers only what it was asked for, so the page asks
 * for these itself, in the one query {@link nearQuery} writes. */
export type Near = { links: Bundle[]; comments: Bundle[] }

/** The one query a page asks about the entity it draws: the links it is in,
 * bar META, and the comments aimed at it — each only where this vocabulary
 * has the component, and none at all where it has neither. */
export let nearQuery = (vocab: Vocab, eid: string): Built | null => {
  let arms = [
    ...vocab.comp('edge')
      ? [line`.edge.from=${eid}`, line`.edge.to=${eid}`]
      : [],
    ...vocab.comp('comment') ? [line`.comment.target=${eid}`] : [],
  ]
  return arms.length
    ? among([
      line`(${sub(among(arms, '|'))})`,
      ...META.filter((m) => vocab.comp(m)).map((m) => line`!${m}`),
      line`.limit=${ENOUGH}`,
      line`*`,
    ], '&')
    : null
}

// The answer to {@link nearQuery}, told apart: a comment aimed at the entity,
// or a link.
export let nearOf = (eid: string, found: Bundle[]): Near => ({
  links: found.filter((b) => b.edge),
  comments: found.filter((b) =>
    (b.comment as { target?: string } | undefined)?.target == eid
  ),
})

// What a page says about the entity it draws: each link as the entity at its
// other end, grouped by relation and direction — `requires` for what it
// requires, and the relation's `reversed` phrase (@yaks/edge), `required by`,
// for the entities that require it — and the comments aimed at it.
let around = (
  vocab: Vocab,
  it: Bundle,
  near: Near,
  held: Map<string, Bundle>,
): { relations: Related[]; comments: Bundle[] } => {
  let eid = it.entity.eid
  let named = names(vocab)
  let back = reversed(vocab)
  let groups = new Map<string, Bundle[]>()
  for (let b of near.links) {
    let rel = relationOf(vocab, b)
    let edge = b.edge as { from?: string; to?: string } | undefined
    if (!rel || !edge) continue
    let out = edge.from == eid
    let other = (out ? edge.to : edge.from) ?? ''
    let title = out ? rel : back[named[rel]] ?? `${rel} ←`
    groups.set(title, [
      ...groups.get(title) ?? [],
      held.get(other) ?? { entity: { eid: other } },
    ])
  }
  // Asked for at most ENOUGH, so a full answer counts only what it holds.
  let more = near.links.length + near.comments.length >= ENOUGH ? '+' : ''
  let relations = [...groups].map(([title, items]) => ({
    title: items.length > MOST
      ? `${title} (${MOST} of ${items.length}${more})`
      : title,
    items: items.slice(0, MOST),
  }))
  return { relations, comments: near.comments }
}

// An answer's entities, and apart from them its search hits: what a search
// found, or what a call's new entities were found near.
export let parted = (answer: Bundle[]): { them: Bundle[]; hits: Bundle[] } => ({
  them: answer.filter((b) => !hitOf(b)),
  hits: answer.filter(hitOf),
})

// What an answer draws, in whatever tree `draw` builds, as groups of lines: a
// lone entity drawn as a `page` as its `Page`, with what the page holds beside
// it, or else every entity as its `Tile`, a line apiece; then every hit, a
// line apiece. The one composition every lowering shares.
export let drawn = <Node>(
  vocab: Vocab,
  answer: Bundle[],
  named: Bundle[],
  page: Near | undefined,
  draw: (b: Bundle, view: string, ctx: Shown<Node>) => Node | null,
  want: Wants = {},
): (Node | null)[][] => {
  let near = page ?? nothing
  let ctx = shown(
    vocab,
    answer,
    draw,
    named,
    [...answer, ...near.links, ...near.comments],
    want,
  )
  let { them, hits } = parted(answer)
  let found = hits.map((b) => draw(b, 'Search.Tile', ctx))
  let [lone] = them
  let held = new Map([...named, ...answer].map((b) => [b.entity.eid, b]))
  let drew = viewOf(them, !!page) == 'Page'
    ? [draw(lone, 'Page', { ...ctx, ...around(vocab, lone, near, held) })]
    : them.map((b) => draw(b, 'Tile', ctx))
  return [drew, found].filter((g) => g.length)
}

// Groups of lines as one text: a line apiece within a group, a blank line
// between groups.
export let joined = (groups: string[][]): string =>
  groups.map((g) => g.filter(Boolean).join('\n')).filter(Boolean).join('\n\n')

export let nothing: Near = { links: [], comments: [] }

// The token belongs to the body a page just showed, not to related entities
// or compact tiles that show no body.
export let freshness = (answer: Bundle[], page?: Near): string => {
  let { them } = parted(answer)
  let was = viewOf(them, !!page) == 'Page' ? them[0].$was?.doc?.body : undefined
  return was === undefined ? '' : `was: ${was}`
}

/** An answer as the lines a terminal prints. `named` holds the entities its
 * references point at, so each prints as its id; one not there prints as its
 * handle. Each entity is a line, unless the answer is drawn as a `page`: then
 * a lone entity is its `Page`, with what the page holds beside it. */
export let printed = (
  views: Registry,
  vocab: Vocab,
  answer: Bundle[],
  named: Bundle[] = [],
  page?: Near,
  want: Wants = {},
): string => {
  let groups = drawn<Node>(
    vocab,
    answer,
    named,
    page,
    (b, v, c) => tree(views, b, v, vocab, { ...c, deferred: want.deferred }),
    want,
  )
  return joined([
    ...groups.map((g) => g.map((n) => plain(n))),
    [freshness(answer, page)],
  ])
}

/** Where a drawing asks for what it draws beyond the answer, from wherever
 * the answer came from: `lookup` reads entities by eid, so a reference
 * prints as the id a person types, and `query` answers a page's
 * {@link nearQuery}. */
export type Source = {
  lookup: (eids: string[]) => Bundle[] | Promise<Bundle[]>
  query: (q: Line) => Bundle[] | Promise<Bundle[]>
}

// A call's words rather than a row it wrote: said under a name of its own, or
// aimed at the call (@yaks/tools result.ts says them as lines the same way).
let spoken = (b: Bundle): boolean =>
  b.entity.eid[0] == '$' || b.$alias == '$said' || b.output != null

/** What a read that found nothing prints. */
export let NONE = 'none'

/** A write's answer as a person reads it: each entity it changed as that
 * entity now stands, where it still does. The answer itself is the batch as
 * applied — what `--json` prints — and names only what moved, so drawn as it
 * is, `task update T-3 done` would be an entity with a `completed` mark and no
 * title. One that no longer stands (a deletion's tombstone) is drawn as the
 * answer has it, and so are the call's own words (`$said`, or `output` aimed
 * at the call, under whatever eid a host minted for them): they are no row,
 * and asking for one is a graph_show refused as naming nothing. */
export let standing = async (
  answer: Bundle[],
  from: Source,
): Promise<Bundle[]> => {
  let eids = parted(answer).them.filter((b) => !spoken(b))
    .map((b) => b.entity.eid)
  // The lookup's own words are about the lookup, never this answer's.
  let now = new Map(
    (eids.length ? await from.lookup(eids) : []).filter((b) => !spoken(b))
      .map((b) => [b.entity.eid, b]),
  )
  return answer.map((b) => hitOf(b) ? b : now.get(b.entity.eid) ?? b)
}
