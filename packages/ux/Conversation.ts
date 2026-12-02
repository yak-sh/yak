/**
 * A conversation's lines, newest last, as a reader follows them: it stays at
 * the newest line while lines arrive, until the reader scrolls up to read,
 * and it draws the last `take` lines it is given, more when asked. Its state
 * is `Conversation{take, away}` on the page entity its owner names
 * (`conversationAt`): how many lines back it draws, and whether the reader
 * has scrolled away from the newest. It knows no data names: its owner
 * gives it lines already drawn, and what the conversation is doing now.
 *
 * `Conversation.Box` is where a person writes to it: their words are a draft
 * (the host's `drafts`), Enter sends them and Shift+Enter starts a line, and
 * Send emits them as the bundle its owner says they become, Stop a `Stop`
 * event; the owner says where each goes, and spends the draft once the words
 * are taken. Given `onFiles`, it takes files pasted or dropped anywhere on it
 * and emits them, lit while they are held over it; the owner holds them and
 * draws them in its slots.
 *
 * Where it scrolls in a place of its own rather than the page, it holds the
 * page to what a person sees (`fit`): a phone's keyboard shortens the page,
 * so its own scroll area gets shorter and the box sits on the keyboard, and
 * the page itself never scrolls.
 *
 * Whether each fold in a line is open is `Disclosure{open}` in the same page
 * graph, on the page entity of the line and the fold's place in it (`Folds`,
 * `useFold`), so a line drawn again keeps its folds as the reader left them
 * though its words changed ("Reading…" to "Read").
 *
 * Only `h` and hooks, so it paints under any renderer that has them.
 *
 * @module
 */

import {
  createContext,
  createElement as h,
  type JSX,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Button, Transcript } from '@yaks/ui/parts'
import { useNow } from '@yaks/ui/Time'
import { type DatedRow, datedRows, type Timed } from './ConversationLines.ts'
export {
  activityRuns,
  type DatedRow,
  DatedRows,
  datedRows,
} from './ConversationLines.ts'
import { Box, type BoxProps } from './ConversationBox.ts'
import {
  type Disclosed,
  disclosed,
  Disclosure,
  disclosureAt,
  DisclosureMark,
  type DisclosureProps,
  isOpen,
  Loading,
  UNFETCHED,
} from './Disclosure.ts'

/** How many lines it draws before it is asked for more, and how many more
 * each time: a screen or two, so moving to a page holding it lays over a few
 * thousand nodes rather than tens of thousands. A reader scrolling up to the
 * oldest drawn asks for the next. */
export let TAKE = 40

/** How close to the newest line, in px, still reads as at it. */
export let NEAR = 120

/** A line, by the id it is put under (`#row-<id>`): drawn here (`node`), or
 * as it was drawn elsewhere, the server's page (`html`), kept as it is until
 * it is given drawn. */
export type Line = Timed & {
  id: string
  node?: ReactNode
  html?: string
  /** In-progress work, drawn in the reserved activity slot. */
  transient?: boolean
  /** The lines grouped in this row. */
  of?: string[]
}

/** What a conversation holds of its own. */
export type Conversing = {
  /** how many lines back it draws */
  take?: number
  /** the reader has scrolled up from the newest line */
  away?: boolean
}

/** The page entity of `owner`'s conversation with `session`. */
export let conversationAt = (owner: string, session: string): string =>
  derivedEid(['Conversation', owner, session].join('|'))

/** Its state, as `e` holds it. */
export let conversingOf = (e?: Bundle): Conversing =>
  (e?.Conversation as Conversing | undefined) ?? {}

/** The bundle it emits: its state, changed. */
export let conversed = (e: Bundle, change: Conversing): Bundle => ({
  entity: { eid: e.entity.eid },
  Conversation: { ...conversingOf(e), ...change },
})

/** Whether the reader is away from the newest line after a scroll from
 * `was` to `now`: back once they are near it, away once they scrolled up,
 * as they were otherwise. */
export let scrolled = (
  away: boolean,
  { was, now, near }: { was: number; now: number; near: boolean },
): boolean => near ? false : now < was ? true : away

/** The lines it draws of those it is given, and how many earlier it does
 * not: those before its `take`, and those its owner was not given
 * (`earlier`). */
export let shown = (
  lines: Line[],
  take = TAKE,
  earlier = 0,
): { lines: Line[]; hidden: number } => {
  let drawn = take >= lines.length ? lines : lines.slice(lines.length - take)
  return { lines: drawn, hidden: lines.length - drawn.length + earlier }
}

/** What its owner gives it. Any other prop goes on the conversation itself. */
export type ConversationProps = {
  e: Bundle
  onChange: (b: Bundle) => void
  /** the page graph's state an eid names: its folds', which it emits through
   * `onChange` too; without it every fold is drawn closed */
  state?: (eid: string) => Bundle | undefined
  lines: Line[]
  display?: (lines: Line[], row: DatedRow<Line>, now: number) => ReactNode
  beforeLines?: ReactNode
  /** what the conversation is doing now, said under its lines */
  now?: ReactNode
  /** how many lines came before these, that its owner can bring */
  earlier?: number
  /** older history is available, with its size unknown */
  more?: boolean
  /** what scrolls it: the nearest scrolling place around it, or the page */
  pane?: () => HTMLElement | null
  [attribute: string]: unknown
}

// The folds drawn under a conversation: where their state is read and goes;
// and under a line, which line it is and how many folds it has drawn.
type Held = {
  state?: (eid: string) => Bundle | undefined
  onChange?: (b: Bundle) => void
  line?: { at: string; n: number }
}
let Held = createContext<Held>({})

/** What is drawn under it is a line's, `line` its id: each fold in it is
 * owned by the line and its place there. A conversation puts every line it
 * draws under one, and a line inside a fold (a call's turn) is under one of
 * its own. */
export let Folds = (
  { line, children }: { line: string; children?: ReactNode },
): JSX.Element => {
  let up = useContext(Held)
  // How many folds it has drawn, kept while it is: a fold drawn again keeps
  // its place though its line drew others before it.
  let placed = useRef({ n: 0 })
  return h(Held.Provider, {
    value: { ...up, line: Object.assign(placed.current, { at: line }) },
    children,
  })
}

/** The state of a fold its line draws, for a `Disclosure` and its
 * `DisclosureMark`: on `disclosureAt` its line and its place in it, the
 * order its line first drew its folds in, which a server's drawing and the
 * page's mounted over it share. Its conversation reads and keeps it; outside
 * one it is closed, and outside a line it is none and the fold is a plain
 * `details`. */
export let useFold = (): Disclosed => {
  let held = useContext(Held)
  let place = useRef<number | null>(null)
  if (!held.line) return {}
  place.current ??= held.line.n++
  let eid = disclosureAt(`${held.line.at} ${place.current}`)
  return {
    e: held.state?.(eid) ?? { entity: { eid } },
    onChange: held.onChange,
  }
}

/** A fold in a line: a `Disclosure` on the state `useFold` gives it. */
export let Fold = (
  props: Omit<DisclosureProps, keyof Disclosed>,
): JSX.Element => h(Disclosure, { ...props, ...useFold() })

export { type BoxProps, stopped } from './ConversationBox.ts'
export { disclosed, Disclosure, DisclosureMark, isOpen, Loading, UNFETCHED }

// What scrolls the page.
let paged = (doc: Document): HTMLElement =>
  (doc.scrollingElement ?? doc.documentElement) as HTMLElement

// The nearest place around `at` that scrolls, or the page.
let scroller = (at: HTMLElement): HTMLElement => {
  let win = at.ownerDocument.defaultView
  for (let p = at.parentElement; p; p = p.parentElement) {
    let y = win?.getComputedStyle?.(p).overflowY
    if (y == 'auto' || y == 'scroll') return p
  }
  return paged(at.ownerDocument)
}

// An address outside the conversation names a layer over it.
let addressed = (el: HTMLElement) => {
  let doc = el.ownerDocument
  let id = decodeURIComponent(doc.defaultView?.location?.hash?.slice(1) ?? '')
  return id ? doc.getElementById(id) : null
}

let scrollToBottom = (pane: HTMLElement, slide: boolean) => {
  let smooth = slide &&
    pane.ownerDocument.defaultView?.matchMedia?.(
      '(prefers-reduced-motion: no-preference)',
    ).matches
  if (pane.scrollTo) {
    pane.scrollTo({
      top: pane.scrollHeight,
      behavior: smooth ? 'smooth' : 'instant',
    })
  } else pane.scrollTop = pane.scrollHeight
}

export let transcriptRow = (
  line: Line,
  divider?: ReactNode,
  before?: string,
): JSX.Element => {
  let props = {
    id: `row-${line.id}`,
    'data-line-at': line.at,
    'data-line-of': line.of?.join(','),
    'data-transient': line.transient ? '' : undefined,
    'data-before': before,
  }
  return line.html == null
    ? h(
      Folds,
      { key: line.id, line: line.id },
      h(Transcript.Row, props, divider, h(Transcript.Content, {}, line.node)),
    )
    : h(
      Transcript.Row,
      { ...props, key: line.id },
      divider,
      h(Transcript.Content, {
        dangerouslySetInnerHTML: { __html: line.html },
      }),
    )
}

let activityRows = (lines: Line[], visible: Set<string>) => {
  let rows: ReactNode[] = []
  let before: string | undefined
  for (let i = lines.length - 1; i >= 0; i--) {
    let line = lines[i]
    if (line.transient) rows.push(transcriptRow(line, undefined, before))
    else if (visible.has(line.id)) before = line.id
  }
  return rows.reverse()
}

/** The visual viewport, as much of it as `seen` reads. */
export type Seen = { height: number; scale: number; offsetTop: number }

/** What the page is held to, given the visual viewport, how far the page is
 * scrolled, and whether a field is typed in: while one is, its height in px,
 * which the keyboard shortens, at the page's own scale, and otherwise none,
 * so it is the whole window; and whether the page goes back to its top,
 * which it does unless a person pinched it larger, when where it is shown is
 * theirs. */
export let seen = (
  view: Seen,
  scrollY: number,
  typing: boolean,
): { height?: number; top: boolean } => ({
  ...(typing && { height: Math.round(view.height * view.scale) }),
  top: view.scale == 1 && (scrollY > 0 || view.offsetTop > 0),
})

/** The property a page's frame takes its height from, set on its root:
 * `height: var(--viewport-height, 100dvh)`. */
export let VIEWPORT = '--viewport-height'

// What a keyboard comes up for.
let EDITABLE = 'input, textarea, select, [contenteditable]'

/** Holds `doc`'s page to what a person sees as it changes (`seen`): a
 * keyboard opening shortens it rather than scrolling it, which iOS Safari
 * does whatever the viewport meta says. It holds a height only while a field
 * is typed in, and reads it again whenever the visual viewport or window
 * changes, focus moves and a finger lifts, since iOS does not always tell the
 * visual viewport a keyboard closed (around a swipe). Returns what lets it
 * go. */
export let fit = (doc: Document): () => void => {
  let win = doc.defaultView
  let view = win?.visualViewport
  if (!win || !view) return () => {}
  let root = doc.documentElement
  // Focus leaving is heard before it has gone.
  let held = (ev?: Event) => {
    let at = doc.activeElement
    let typing = !!at?.matches?.(EDITABLE) &&
      !(ev?.type == 'focusout' && ev.target == at)
    let { height, top } = seen(view, win.scrollY ?? 0, typing)
    if (height == null) root.style.removeProperty(VIEWPORT)
    else root.style.setProperty(VIEWPORT, `${height}px`)
    if (top) win.scrollTo(0, 0)
  }
  let heard: [EventTarget, string][] = [
    [view, 'resize'],
    [view, 'scroll'],
    [win, 'resize'],
    [doc, 'focusin'],
    [doc, 'focusout'],
    [doc, 'touchend'],
    [doc, 'touchcancel'],
  ]
  held()
  for (let [at, type] of heard) at.addEventListener(type, held)
  return () => {
    for (let [at, type] of heard) at.removeEventListener(type, held)
    root.style.removeProperty(VIEWPORT)
  }
}

/** The lines, the newest last, with what it is doing now under them;
 * `Conversation.Box` is where a person writes to it. */
export let Conversation: ((p: ConversationProps) => JSX.Element) & {
  Box: (p: BoxProps) => JSX.Element
} = Object.assign((
  {
    e,
    onChange,
    state,
    lines,
    display,
    beforeLines,
    now,
    earlier,
    more,
    pane,
    ...rest
  }: ConversationProps,
): JSX.Element => {
  let { take = TAKE, away = false } = conversingOf(e)
  let clock = useNow()
  let previous = useRef<
    {
      visible: Set<string>
      durable: Set<string>
      activity: Set<string>
    } | null
  >(null)
  let permanent = lines.filter((line) => !line.transient)
  // The initial window limits what a fresh view draws. Keep the rows this
  // reader has already seen as messages arrive at its other end.
  let start = permanent.findIndex((line) =>
    previous.current?.visible.has(line.id)
  )
  let drawn = shown(
    permanent,
    start < 0 ? take : Math.max(take, permanent.length - start),
    earlier,
  )
  let visible = new Set(drawn.lines.map((line) => line.id))
  let durable = permanent.flatMap((line) => line.of ?? [line.id])
  let activity = lines.filter((line) => line.transient)
  let [unread, setUnread] = useState(false)
  let kept = new Set(
    [...drawn.lines, ...activity].filter((line) => line.html != null).map((
      line,
    ) => `row-${line.id}`),
  )
  let root = useRef<HTMLElement>(null)
  // What the listeners read: the latest of what it was given, the place
  // that scrolls, and where the reader last was in it.
  let at = useRef({
    e,
    onChange,
    state,
    kept,
    away,
    pane: null as HTMLElement | null,
    y: 0,
    bottom: 0,
    hidden: 0,
    take,
    asked: 0,
    older: () => {},
  })
  at.current = { ...at.current, e, onChange, state, kept }
  let fromServer = (target: Element) => {
    // A grouped line can hold rows of its own, including a sub-thread.
    let row = target.closest?.('.Transcript_Row')
    while (row && root.current?.contains(row)) {
      if (at.current.kept.has(row.id)) return true
      row = row.parentElement?.closest('.Transcript_Row') ?? null
    }
    return false
  }
  let say = (away: boolean) => {
    if (away == at.current.away) return
    at.current.away = away
    at.current.onChange(conversed(at.current.e, { away }))
  }
  // A conversation standing hidden (another view of its page showing) moves
  // nothing: the pane it shares is that view's.
  let unseen = () => !!root.current?.closest('[hidden]')
  let covered = () => {
    let el = root.current
    if (!el) return false
    let address = addressed(el)
    return address && !el.contains(address)
  }
  let newest = (slide = false, force = false) => {
    let p = at.current.pane
    if (!p || unseen() || covered()) return
    let bottom = Math.max(0, p.scrollHeight - p.clientHeight)
    if (!force && bottom == at.current.bottom) return
    at.current.bottom = bottom
    scrollToBottom(p, slide)
    at.current.y = p.scrollTop
  }
  // A line kept as the server drew it holds folds and marks no state drew:
  // each is opened or closed as the page holds it.
  useLayoutEffect(() => {
    let el = root.current
    if (!el || !state) return
    for (let fold of el.querySelectorAll('[data-disclosure]')) {
      if (!fromServer(fold)) continue
      let open = isOpen(state(fold.getAttribute('data-disclosure')!))
      if (open != fold.hasAttribute('open')) fold.toggleAttribute('open', open)
    }
    for (let mark of el.querySelectorAll('[data-disclosure-mark]')) {
      if (!fromServer(mark)) continue
      let open = isOpen(state(mark.getAttribute('data-disclosure-mark')!))
      mark.setAttribute('aria-expanded', String(open))
    }
  })
  // Earlier lines are put above where the reader is, who stays there.
  let first = drawn.lines[0]?.id
  let fromFoot = useRef<{ distance: number; first?: string } | null>(null)
  let older = () => {
    let p = at.current.pane
    fromFoot.current = p
      ? { distance: p.scrollHeight - p.scrollTop, first }
      : null
    at.current.away = true
    onChange(
      conversed(e, {
        take: Math.max(take, drawn.lines.length) + TAKE,
        away: true,
      }),
    )
  }
  at.current = {
    ...at.current,
    hidden: drawn.hidden + Number(!!more),
    take,
    older,
  }
  // Set up before the first paint, so it is first seen at the newest.
  useLayoutEffect(() => {
    let el = root.current
    let win = el?.ownerDocument.defaultView
    if (!el || !win) return
    let p = pane?.() ?? scroller(el)
    at.current.pane = p
    let unfit = p == paged(el.ownerDocument) ? () => {} : fit(el.ownerDocument)
    let near = () =>
      !p.clientHeight || p.clientHeight + p.scrollTop >= p.scrollHeight - 2
    let opened = () => {
      let line = addressed(el)
      if (!line || !el.contains(line)) return void newest(false, true)
      // A copied link can name an entry within an activity fold.
      for (
        let fold = line.closest('details');
        fold;
        fold = fold.parentElement?.closest('details') ?? null
      ) {
        if (fold.open) continue
        fold.open = true
        let eid = fold.getAttribute('data-disclosure')
        if (eid) {
          queueMicrotask(() => {
            if (!root.current) return
            let was = at.current.state?.(eid) ?? { entity: { eid } }
            if (!isOpen(was)) at.current.onChange(disclosed(was, true))
          })
        }
      }
      line.scrollIntoView({ block: 'center', behavior: 'instant' })
      at.current.y = p.scrollTop
      say(true)
    }
    opened()
    let scroll = () => {
      if (covered() || unseen()) return
      let now = p.scrollTop
      let was = at.current.y
      at.current.y = now
      say(scrolled(at.current.away, { was, now, near: near() }))
      // Near the oldest drawn, the next earlier lines come in, once a take.
      let { hidden, take, asked } = at.current
      if (now < was && now < NEAR && hidden && asked != take) {
        at.current.asked = take
        at.current.older()
      }
    }
    let grown = () => {
      if (!at.current.away) newest()
    }
    let hash = () => {
      if (addressed(el)) opened()
      else if (!at.current.away) newest(false, true)
    }
    // A fold of a line kept as the server drew it that the browser opened or
    // closed by itself (a find in the page), which the page then holds so;
    // one drawn from its state only says what it was told.
    let toggled = (ev: Event) => {
      let fold = ev.target as Element
      if (!fromServer(fold)) return
      let eid = fold.getAttribute?.('data-disclosure')
      if (!eid) return
      let open = fold.hasAttribute('open')
      let was = at.current.state?.(eid) ?? { entity: { eid } }
      if (isOpen(was) != open) at.current.onChange(disclosed(was, open))
    }
    // A press on such a fold's summary, or on a mark, which no script drawn
    // there hears: the page holds the other state at once, as a fold drawn
    // from its state does. Left to the browser, the fold would change first
    // and the page hear of it later, and a drawing in between (a scroll, a
    // word streamed) would put it back as the page last held it. Live
    // components handle their own events through their renderer.
    let pressed = (ev: Event) => {
      if (ev.defaultPrevented) return
      let target = ev.target as Element
      if (!fromServer(target)) return
      let mark = target.closest?.('[data-disclosure-mark]')
      let summary = mark ? null : target.closest?.('summary')
      let fold = summary?.parentElement
      // A link or button in a summary is its own to press.
      let own = summary?.contains(target.closest('a, button'))
      let eid = mark?.getAttribute('data-disclosure-mark') ??
        (own ? null : fold?.getAttribute('data-disclosure'))
      if (!eid) return
      if (!mark) ev.preventDefault()
      let was = at.current.state?.(eid) ?? { entity: { eid } }
      at.current.onChange(disclosed(was, !isOpen(was)))
    }
    el.addEventListener('toggle', toggled, true)
    el.addEventListener('click', pressed)
    p.addEventListener('scroll', scroll, { passive: true })
    win.addEventListener('resize', grown)
    win.addEventListener('hashchange', hash)
    let sizes = win.ResizeObserver ? new win.ResizeObserver(grown) : null
    sizes?.observe(p)
    sizes?.observe(el)
    return () => {
      el.removeEventListener('toggle', toggled, true)
      el.removeEventListener('click', pressed)
      p.removeEventListener('scroll', scroll)
      win.removeEventListener('resize', grown)
      win.removeEventListener('hashchange', hash)
      sizes?.disconnect()
      unfit()
    }
  }, [])
  useLayoutEffect(() => {
    let was = previous.current
    previous.current = {
      visible,
      durable: new Set(durable),
      activity: new Set(activity.map((line) => line.id)),
    }
    // History may be prepended. It is an arrival only when a new line
    // follows the first line we knew, or work in the slot has settled.
    let known = durable.findIndex((id) => was?.durable.has(id))
    let arrived = !!was &&
      durable.some((id, i) =>
        !was.durable.has(id) && (i > known || was.activity.has(id))
      )
    let returning = at.current.away && !away
    at.current.away = away
    if (away) {
      if (arrived) setUnread(true)
    } else {
      if (unread) setUnread(false)
      newest(arrived, returning)
    }
  })
  useLayoutEffect(() => {
    let p = at.current.pane, foot = fromFoot.current
    if (!p || !foot || foot.first == first) return
    fromFoot.current = null
    p.scrollTop = p.scrollHeight - foot.distance
    at.current.y = p.scrollTop
  }, [first])
  return h(
    Held.Provider,
    { value: { state, onChange } },
    h(
      Transcript,
      { ...rest, elRef: root },
      away
        ? h(
          Transcript.Jump,
          {},
          h(Transcript.Newest, {
            type: 'button',
            mod: 'quiet',
            onClick: () => {
              say(false)
              newest(false, true)
            },
          }, unread ? 'New message' : 'Newest'),
        )
        : null,
      drawn.hidden || more
        ? h(
          Button,
          { type: 'button', mod: 'quiet', onClick: older },
          more ? 'Show earlier' : `Show ${drawn.hidden} earlier`,
        )
        : null,
      beforeLines,
      h(
        Transcript.Lines,
        {},
        display
          ? display(drawn.lines, transcriptRow, clock)
          : datedRows(drawn.lines, transcriptRow, clock),
      ),
      h(
        Transcript.Activity,
        {},
        now == null ? null : h(Transcript.Status, { role: 'status' }, now),
        activityRows(lines, visible),
      ),
    ),
  )
}, { Box })
