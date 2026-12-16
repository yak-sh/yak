/**
 * A conversation's lines, newest last, as a reader follows them: it stays at
 * the newest line while lines arrive, until the reader scrolls up to read,
 * and it draws the last `take` lines it is given, and earlier ones as the
 * reader comes within a screen of the oldest drawn, or while they don't fill
 * the pane, from its owner when it holds no more; none while the oldest
 * stands hidden in a closed fold, where earlier ones would stand too. Its state
 * is `Conversation{take, away}` on the page entity its owner names
 * (`conversationAt`): how many lines back it draws, and whether the reader
 * has scrolled away from the newest, which only they do (./anchored.ts);
 * Newest shows only then. It knows no data names: its owner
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
import {
  type MessageApp,
  MessageOrigin,
  MessageQuote,
  type ReplyTo,
  Transcript,
} from '@yaks/ui/parts'
import { flash } from '@yaks/ui/highlight-target'
import { DrawnAt, useNow } from '@yaks/ui/Time'
import {
  type DatedRow,
  datedRows,
  type RowAs,
  type Timed,
} from './ConversationLines.ts'
import { type Anchored, anchored, scroller } from './anchored.ts'
export {
  activityRuns,
  type DatedRow,
  DatedRows,
  datedRows,
  type RowAs,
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

/** How many lines it draws before it brings more, and how many more each
 * time: a screen or two, so moving to a page holding it lays over a few
 * thousand nodes rather than tens of thousands. A reader within a screen of
 * the oldest drawn brings the next. */
export let TAKE = 40

/** A line, by the id it is put under (`#row-<id>`): drawn here (`node`), or
 * as it was drawn elsewhere, the server's page (`html`), kept as it is until
 * it is given drawn. */
export type Line = Timed & {
  id: string
  node?: ReactNode
  html?: string
  /** The earlier message to quote above this line and jump back to. */
  replyTo?: ReplyTo
  /** The app it was said in, named above it where the view is not that app. */
  origin?: { app: MessageApp; mine?: boolean }
  /** In-progress work, drawn in the reserved activity slot. */
  transient?: boolean
  /** The lines grouped in this row. */
  of?: string[]
  /** where it stands in the conversation's order: the sequence of the first
   * entry it draws */
  seq?: number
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
  /** Bring an addressed row into the list and open groups hiding it.
   * Call shown once it can be scrolled to. A new address cancels the last. */
  onReveal?: (
    id: string,
    shown: (row: string) => void,
    signal: AbortSignal,
  ) => void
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
  /** Set false for a floating conversation over an independently scrolling
   * page. Fitting a full-page chat would move that page back to its top. */
  fitViewport?: boolean
  /** Keep space for work below the lines. A compact chat that shows status
   * beside its composer can leave the space out. */
  reserveActivity?: boolean
  /** whether a line arriving below a reader away from the newest is news to
   * them, which the way back to the newest says ("New message"): every line,
   * unless told */
  news?: (line: Line) => boolean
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

// An address outside the conversation names a layer over it.
let addressed = (el: HTMLElement) => {
  let doc = el.ownerDocument
  let id = decodeURIComponent(doc.defaultView?.location?.hash?.slice(1) ?? '')
  return id ? doc.getElementById(id) : null
}

// The rows under `at` that no other row holds: its children that are rows,
// and those a wrapper between holds (a fold in a line, a thread's replies).
let rowsIn = (at: Element): Element[] =>
  [...at.children].flatMap((c) => c.id.startsWith('row-') ? [c] : rowsIn(c))
// The conversation's own rows, read down from its list of lines: a long
// conversation is not searched node by node for them on every change.
let rowsOf = (el: HTMLElement): Element[] => {
  let list = [...el.children].find((c) =>
    c.classList.contains('Transcript_Lines')
  )
  return list ? rowsIn(list) : []
}

// Whether the oldest row drawn stands hidden in a closed fold (messages
// about other things beside an app, a thread's replies). Earlier lines would
// stand hidden in it too, so none is brought to fill the pane: brought, every
// line of a long conversation would be read and drawn, never seen.
let foldedFirst = (el: HTMLElement): boolean =>
  el.contains(rowsOf(el)[0]?.closest('[data-folded]') ?? null)

export let transcriptRow = (
  line: Line,
  divider?: ReactNode,
  { hidden, before }: RowAs & { before?: string } = {},
): JSX.Element => {
  let { replyTo, origin } = line
  let props = {
    id: `row-${line.id}`,
    'data-eid': line.id,
    'data-folded': hidden ? '' : undefined,
    'data-line-at': line.at,
    'data-line-of': line.of?.join(','),
    'data-line-seq': line.seq,
    'data-transient': line.transient ? '' : undefined,
    'data-before': before,
  }
  // A line drawn as the server drew it, or from its entries, is one row: a
  // read or a frame that draws it the other way swaps its content and keeps
  // the row, which keeps its place and height in the list.
  return h(
    Folds,
    { key: line.id, line: line.id },
    h(
      Transcript.Row,
      props,
      divider,
      origin ? h(MessageOrigin, origin) : null,
      replyTo ? h(MessageQuote, replyTo) : null,
      line.html == null
        ? h(Transcript.Content, { key: 'node' }, line.node)
        : h(Transcript.Content, {
          key: 'html',
          dangerouslySetInnerHTML: { __html: line.html },
        }),
    ),
  )
}

let activityRows = (lines: Line[], visible: Set<string>) => {
  let rows: ReactNode[] = []
  let before: string | undefined
  for (let i = lines.length - 1; i >= 0; i--) {
    let line = lines[i]
    if (line.transient) rows.push(transcriptRow(line, undefined, { before }))
    else if (visible.has(line.id)) before = line.id
  }
  return rows.reverse()
}

/** The visual viewport, as much of it as `seen` reads. */
export type Seen = { height: number; scale: number; offsetTop: number }

/** What the page is held to, given the visual viewport, how far the page is
 * scrolled, whether a field is typed in, and the window's height: while one
 * is and a keyboard covers part of the window, the visual viewport's height
 * in px at the page's own scale, and otherwise none, so it is the whole
 * window; and whether the page goes back to its top, which it does unless a
 * person pinched it larger, when where it is shown is theirs. A field typed
 * in with nothing over the window holds no height: the root's property
 * changing restyles every element on the page, so leaving the field would
 * cost a press a frame of the whole page for nothing. */
export let seen = (
  view: Seen,
  scrollY: number,
  typing: boolean,
  whole: number,
): { height?: number; top: boolean } => {
  let height = Math.round(view.height * view.scale)
  return {
    ...(typing && height < whole && { height }),
    top: view.scale == 1 && (scrollY > 0 || view.offsetTop > 0),
  }
}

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
    let { height, top } = seen(view, win.scrollY ?? 0, typing, win.innerHeight)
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
 * `Conversation.Box` is where a person writes to it. Showing nothing at all,
 * no line, no way to earlier ones and nothing going on, it is marked
 * `data-empty`, for its owner's empty state. */
export let Conversation: ((p: ConversationProps) => JSX.Element) & {
  Box: (p: BoxProps) => JSX.Element
} = Object.assign((
  {
    e,
    onChange,
    state,
    onReveal,
    lines,
    display,
    beforeLines,
    now,
    earlier,
    more,
    pane,
    fitViewport = true,
    reserveActivity = true,
    news,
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
    onReveal,
    kept,
    lines,
    news,
    away,
    // whether its last drawing had the reader away, which tells their coming
    // back from their leaving told meanwhile (`say`)
    drew: away,
    pane: null as HTMLElement | null,
    list: null as Anchored | null,
    // whether there are earlier lines to bring, what it drew when it last
    // asked for them, and what it draws now: it asks again once its owner's
    // answer changed what it draws
    earlier: false,
    asked: '',
    drawn: '',
    // how many lines it drew when it last asked
    rows: -1,
    older: () => {},
  })
  at.current = {
    ...at.current,
    e,
    onChange,
    state,
    onReveal,
    kept,
    lines,
    news,
  }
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
  let newest = (slide = false) => at.current.list?.newest(slide)
  // A line kept as the server drew it holds folds and marks no state drew:
  // each is opened or closed as the page holds it. Only those lines are
  // searched, not every fold the conversation drew.
  useLayoutEffect(() => {
    let el = root.current
    if (!el || !state) return
    for (let id of kept) {
      let row = el.ownerDocument.getElementById(id)
      if (!row || !el.contains(row)) continue
      for (let fold of row.querySelectorAll('[data-disclosure]')) {
        let open = isOpen(state(fold.getAttribute('data-disclosure')!))
        if (open != fold.hasAttribute('open')) {
          fold.toggleAttribute('open', open)
        }
      }
      for (let mark of row.querySelectorAll('[data-disclosure-mark]')) {
        let open = isOpen(state(mark.getAttribute('data-disclosure-mark')!))
        mark.setAttribute('aria-expanded', String(open))
      }
    }
  })
  // Earlier lines are put above where the reader is, who stays there
  // (`anchored`). An ask that brought no line to draw (what came folded into
  // one already drawn) asks for twice as many next, so a run of them folded
  // together is passed in a few asks rather than one a take.
  let older = () => {
    let from = Math.max(take, drawn.lines.length)
    let by = drawn.lines.length > at.current.rows ? TAKE : from
    at.current.rows = drawn.lines.length
    onChange(conversed(e, { take: from + by }))
  }
  at.current = {
    ...at.current,
    earlier: !!(drawn.hidden || more),
    drawn: [drawn.lines.length, durable.length, earlier ?? 0, !!more].join(),
    older,
  }
  // Set up before the first paint, so it is first seen at the newest.
  useLayoutEffect(() => {
    let el = root.current
    let win = el?.ownerDocument.defaultView
    if (!el || !win) return
    let p = pane?.() ?? scroller(el)
    at.current.pane = p
    let unfit = fitViewport && p != paged(el.ownerDocument)
      ? fit(el.ownerDocument)
      : () => {}
    let list = anchored(p, {
      content: el,
      rows: () => rowsOf(el),
      follow: !at.current.away,
      onFollow: (follow) => say(!follow),
      counts: (row) => {
        let { lines, news } = at.current
        let line = lines.find((l) => `row-${l.id}` == row.id)
        return !!line && (news?.(line) ?? true)
      },
      onUnseen: setUnread,
      idle: () => unseen() || !!covered(),
      older: () => {
        let { earlier, asked, drawn } = at.current
        if (!earlier || asked == drawn || foldedFirst(el)) return
        at.current.asked = drawn
        at.current.older()
      },
    })
    at.current.list = list
    let clear: (() => void) | undefined
    let seeking: AbortController | undefined
    let opened = (line: Element) => {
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
      clear = flash(line)
      // Read the new position before a layout change can restore the old one.
      list.read()
    }
    let visit = (hash: string, opening = false) => {
      seeking?.abort()
      clear?.()
      let id = decodeURIComponent(hash.slice(1))
      let row = id && el.ownerDocument.getElementById(id)
      if (row && el.contains(row) && !row.closest('[data-folded]')) {
        return opened(row)
      }
      let reveal = at.current.onReveal
      if (id.startsWith('row-') && reveal && !unseen()) {
        seeking = new AbortController()
        let { signal } = seeking
        let shown = (rowId: string) => {
          let doc = el.ownerDocument
          let target = doc.getElementById(id) ??
            doc.getElementById('row-' + rowId)
          if (!signal.aborted && target && el.contains(target)) opened(target)
        }
        // Opening a fold can redraw the conversation synchronously. Finish
        // the initial mount before asking its owner to bring that row.
        let bring = () => !signal.aborted && reveal(id.slice(4), shown, signal)
        if (opening) queueMicrotask(bring)
        else bring()
      } else if (!at.current.away) newest()
    }
    let hash = () => visit(win.location?.hash ?? '')
    visit(win.location?.hash ?? '', true)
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
    let pressed = (ev: MouseEvent) => {
      if (ev.defaultPrevented) return
      let target = ev.target as Element
      let quote = target.closest?.('a.Transcript_Quote')?.getAttribute('href')
      if (
        quote?.startsWith('#row-') && !ev.metaKey && !ev.ctrlKey &&
        !ev.shiftKey && !ev.altKey
      ) {
        ev.preventDefault()
        // Repeating the same jump has no hashchange. Avoid the browser's
        // second scroll to the top of the row after we have centered it.
        if (win.location?.hash != quote) {
          win.history?.pushState(win.history.state, '', quote)
        }
        return visit(quote)
      }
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
    win.addEventListener('hashchange', hash)
    return () => {
      seeking?.abort()
      clear?.()
      el.removeEventListener('toggle', toggled, true)
      el.removeEventListener('click', pressed)
      win.removeEventListener('hashchange', hash)
      list.stop()
      at.current.list = null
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
    // Where the page holds the reader to be can come a drawing after they
    // moved, once its graph lands what it was told: only a change in it to
    // other than it was last told is its owner's (their Newest), and
    // otherwise the list, which heard the reader, says whether they follow
    // the newest.
    let told = away != at.current.drew && away != at.current.away
    if (away != at.current.drew) at.current.away = away
    at.current.drew = away
    let list = at.current.list
    if (told && !away) newest()
    else if (list?.follows() && !told && arrived) newest(arrived)
    else {
      if (told && list?.follows()) list.read(false)
      list?.hold()
    }
  })
  // Every date in it is drawn about one moment, which it says
  // (`drawnAt`), so a page hydrating over a server's drawing draws the
  // same ages and dividers before it reads its own clock.
  return h(
    Held.Provider,
    { value: { state, onChange } },
    h(
      DrawnAt.Provider,
      { value: clock },
      h(
        Transcript,
        {
          ...rest,
          elRef: root,
          'data-drawn-at': clock,
          // Nothing drawn, nothing earlier to bring and nothing going on: its
          // owner's empty state shows only then.
          'data-empty':
            drawn.lines.length || drawn.hidden || more || now != null ||
              activity.length
              ? undefined
              : '',
        },
        beforeLines,
        h(
          Transcript.Lines,
          {},
          display
            ? display(drawn.lines, transcriptRow, clock)
            : datedRows(drawn.lines, transcriptRow, clock),
        ),
        (reserveActivity || now != null || activity.length > 0) && h(
          Transcript.Activity,
          {},
          now == null ? null : h(Transcript.Status, { role: 'status' }, now),
          activityRows(lines, visible),
        ),
        away
          ? h(
            Transcript.Jump,
            {},
            h(Transcript.Newest, {
              type: 'button',
              mod: 'quiet',
              onClick: () => {
                say(false)
                newest()
              },
            }, unread ? 'New message' : 'Newest'),
          )
          : null,
      ),
    ),
  )
}, { Box })

/** The moment the conversation a server drew under `at` was drawn about,
 * which a page hydrating over it gives its dates (@yaks/ui `DrawnAt`). */
export let drawnAt = (at: ParentNode): number | undefined => {
  let said = at.querySelector('[data-drawn-at]')?.getAttribute('data-drawn-at')
  return said ? Number(said) : undefined
}

export {
  type Chat,
  type ChatInput,
  conversation,
  type ConversationClient,
  type ConversationOptions,
  type ConversationState,
  useConversation,
} from './useConversation.ts'
