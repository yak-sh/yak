/** @jsxImportSource react */
import { vocab } from '../../types.ts'
import { type Ent } from '../../types.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { unmime } from '../../rfc2047.ts'
import {
  boardPost,
  byWarmth,
  capable,
  ent,
  row,
  type SubscriptionRead,
  subWindow,
} from '../../live.ts'
import { orderOf, parseQuery, windowOf } from '../../query.ts'
import { block, Button, Cards, Notice, Rows } from '@yaks/ui'
import { Answer } from '@yaks/ux'
import { menuAt } from '../nav.tsx'
import { rankingOffer } from '../offers.ts'
import { useFilteredQuery, useFilterLine, usePassOf } from '../Filter.tsx'
import { dragData } from '../drag.ts'
import { usePinned, usePinTargets } from '../subscriptions.ts'
import { useCut, usePage } from '../useQuery.ts'
import { useDerived } from '../read.ts'
import { Id } from './Inline.tsx'
import { Entity } from '../Entity.tsx'
import { slot, tileLink, type TileProps, tileTitle } from '../Tile.tsx'
import { answeredOf, retryOf } from '../answered.ts'
import type { Bundle } from '@yaks/graph'
import {
  type Away,
  beside,
  Elsewhere,
  Unanswered,
  useHosted,
} from './Elsewhere.tsx'

// A canvas as a linear list — every pinned card's target, one summary row
// each, id chips linking through. The mobile answer to a spatial plane.
// Rows are native draggables: dropped on a canvas they carry their PIN,
// so the existing card relocates there (the row IS that card, listed).
export let List = ({ e }: { e: Ent }) => {
  let pass = usePassOf(e.eid)
  // Each row paints a pin's TARGET with no Card around it, so this face holds
  // those rows itself — nothing else subscribes them (T-22371).
  let ps = usePinned(e.eid)
  usePinTargets(ps)
  let shown = ps.toSorted((a, b) => b.z - a.z).filter((p) => pass(p.target))
  return (
    <Rows>
      <Answer
        answered={answeredOf(shown, pass)}
        empty='Nothing on this canvas'
        failed='The canvas could not load.'
        retry={retryOf(pass.subscription)}
      >
        {(pins) =>
          pins.map((p) => (
            <Rows.Item
              key={p.eid}
              draggable={capable('canvas')}
              onDragStart={(ev: DragEvent) =>
                dragData(ev, p.target, p.view, p.w, p.eid)}
            >
              <Entity eid={p.target} view='List.Tile' />
            </Rows.Item>
          ))}
      </Answer>
    </Rows>
  )
}

// A board as a linear FEED — its query run over the whole graph, not
// just tasks (that's the Board face's job). The Front page (.order=hot)
// reads as the graph-wide feed: warm first; any other board lists newest
// first. Either way the rows read in the order the server takes the window
// in, so the page scrolling asks for next lands below the rows already shown.
// Capped loudly — a "+N more" row, never silent truncation.
export let BoardList = ({ e }: { e: Ent }) => (
  <QueryList
    eid={e.eid}
    query={String(e.board?.query ?? '')}
    away={useHosted(e)}
  />
)

// Saved boards, searches and built-in listings share filtering, paging and
// row faces. `grid` lays the rows out as cards side by side (Grid.Tile), as
// many to a line as fit, one to a line on a phone. `away` is what other graphs
// hold of the same board (./Elsewhere.tsx), listed among these rows.
export let QueryList = (
  { eid, query: saved, grid = false, empty = 'No results.', away }: {
    eid: string
    query: string
    grid?: boolean
    empty?: string
    away?: Away
  },
) => {
  let root = useRef<HTMLDivElement>(null)
  let [size, setSize] = useState(0)
  let [limit, setLimit] = useState(0)
  let query = useFilteredQuery(eid, saved)
  let cut = useCut(query)
  useLayoutEffect(() => {
    let node = root.current?.parentElement
    let measure = () =>
      setSize(Math.max(4, Math.ceil((node?.clientHeight || 480) / 64) + 2))
    measure()
    if (!node || !globalThis.ResizeObserver) return
    let observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => setLimit(0), [eid, query])
  let line = query
  let bound = Infinity
  // A saved query that does not parse is refused here, before any window is
  // measured or asked.
  let refusal: SubscriptionRead | undefined
  try {
    let preds = parseQuery(query)
    bound = windowOf(preds).limit ?? Infinity
    if (!orderOf(preds)) {
      // Open tasks read in the order to take them up. Ranking every task ever
      // filed costs the server a second, so a list of all of them stays newest
      // first.
      let rank = rankingOffer()
      if (
        rank &&
        preds.some((p) =>
          p.comp == 'task' && p.prop == 'status' && p.op == '' &&
          !/done|cancelled/.test(p.value)
        )
      ) line += `&.order=${rank}`
      else if (vocab.prop('entity', 'num')) line += '&.order=-entity.num'
      else if (vocab.prop('created', 'at')) line += '&.order=-created.at'
    }
    // Apply the feed's existing exclusions before the server takes a window.
    // Filtering only the returned window can leave an empty home page when
    // its newest documents are comments, despite older visible content.
    for (
      let name of [
        'card',
        'camera',
        'fold',
        'shelf',
        'cursor',
        'client',
        'comment',
      ]
    ) {
      if (vocab.comp(name)) line += `&!${name}`
    }
    line += '&.limit=' + Math.min(bound, Math.max(size, limit))
  } catch (error) {
    refusal = {
      sub: '',
      state: {
        status: 'failed',
        reason: error instanceof Error ? error.message : String(error),
        reference: query,
      },
    }
  }
  let page = usePage(query, line, !refusal && !!query.trim() && size > 0)
  let boardRead = refusal ?? page.subscription
  let win = boardRead ? subWindow(boardRead.sub) : undefined
  let total = win?.total
  let more = Math.max(
    0,
    Math.min(
      bound,
      win?.total ??
        (page.eids.length == Math.max(size, limit) ? page.eids.length + 1 : 0),
    ) -
      page.eids.length,
  )
  let grow = () => {
    if (more && page.ready) setLimit(Math.max(size, limit) + size)
  }
  useEffect(() => {
    let node = root.current?.parentElement
    if (!node) return
    let scroll = () => {
      if (node.scrollHeight - node.scrollTop - node.clientHeight < 160) grow()
    }
    node.addEventListener('scroll', scroll)
    return () => node.removeEventListener('scroll', scroll)
  }, [more, size, limit, page.ready])
  let rows = useDerived(() => {
    try {
      let listed = boardPost({ eid }, false, page.eids)
      return orderOf(parseQuery(saved)) == 'hot'
        ? listed.map(ent).sort(byWarmth(Date.now())).map((e) => e.eid)
        : listed
    } catch {
      return undefined
    }
  }, [eid, saved, page.eids])
  let filter = useFilterLine(eid)
  // Other graphs' rows join once this graph's first page is in, so nothing is
  // pushed down by the rows the box answers with.
  let { listed, held } = useDerived(
    () =>
      beside(
        saved,
        filter,
        rows ?? [],
        page.ready || rows?.length ? away : undefined,
        !page.ready || more > 0,
        (eid) => row(eid).value as Bundle | undefined,
      ),
    [saved, filter, rows, away, page.ready, more > 0],
  )
  let loadMore = (
    <Button type='button' mod='quiet' onClick={grow}>
      Load more{total != null && ` (${more + held} remaining)`}
    </Button>
  )
  let answered = answeredOf(listed, {
    // A board empty here may still have rows elsewhere.
    ready: page.ready &&
      (!away || listed.length > 0 || away.answer !== undefined),
    subscription: boardRead,
  })
  let Frame = grid ? Cards : Rows
  if (!rows && !answered.refused) return <Frame elRef={root} />
  // The member sub is a WINDOW now (live.ts boardLine), so `rows` is a page of
  // the board and not the board. "+N more" counts against the total the server
  // STATED, or the feed would say "+300 more" while four thousand match — the
  // silent truncation this row exists to prevent. The ephemeral filter is
  // part of this page's query, so the total follows it too.
  return (
    <>
      {cut && <Notice role='status'>{cut}</Notice>}
      {away && <Unanswered away={away} />}
      <Frame elRef={root} mod={!grid && 'ruled'} aria-busy={!page.ready}>
        <Answer
          answered={answered}
          empty={empty}
          updating='Loading more…'
          failed='The list could not load.'
          retry={retryOf(boardRead)}
        >
          {(listed) => (
            <>
              {listed.map((eid) =>
                typeof eid != 'string'
                  ? <Elsewhere key={eid.entity.eid} b={eid} away={away!} />
                  : grid
                  ? <Entity key={eid} eid={eid} view='Grid.Tile' />
                  : (
                    // a feed row dragged onto a canvas spawns the entity as a card
                    <Rows.Item
                      key={eid}
                      draggable={capable('canvas')}
                      onDragStart={(ev: DragEvent) => dragData(ev, eid, 'Full')}
                    >
                      <Entity eid={eid} view='Feed.List.Tile' />
                    </Rows.Item>
                  )
              )}
              {page.ready && more > 0 && (grid ? loadMore : (
                <Rows.More>
                  {loadMore}
                </Rows.More>
              ))}
            </>
          )}
        </Answer>
      </Frame>
    </>
  )
}

// The default list line: title (or kind) + the id chip. The whole tile
// is the LINK — clickProps on the el: click peeks, double click
// navigates — and right-click serves the app menu (menuAt): navigation
// plus the entity's verbs. With no special List.Tile renderer, the registry
// falls through to each entity shape's plain Tile face.
let Line = block('div', 'ListTile', { Title: 'span' })
/** What an entity is called in a line: its title, or the first line it says,
 * or its kind. */
export let summary = (e: Ent) =>
  (e.mail ? unmime(e.doc?.title ?? '') : e.doc?.title) ||
  e.doc?.body?.split('\n').find((line) => line.trim()) || e.kind

export let ListTile = ({ e, slots, onOpen }: TileProps) => (
  <Line {...tileLink(e, onOpen)} onContextMenu={menuAt(e)}>
    {slot(slots, 'before')}
    {/* a mail's stored subject may be an encoded-word — decode to read */}
    <Line.Title {...tileTitle(slots, summary(e))} />
    <Id e={e} />
    {slot(slots, 'after')}
    {slot(slots, 'body')}
  </Line>
)

// Every feed asks for this shared face; the kind-specific Tile still owns
// what the entity says, including session and letter summaries.
export let ListEntry = ({ e, ...props }: TileProps) => (
  <Rows.Link {...tileLink(e, props.onOpen)}>
    <Entity eid={e.eid} view='List.Tile' {...props} />
  </Rows.Link>
)
