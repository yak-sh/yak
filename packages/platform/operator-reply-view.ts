import { createElement as h, type ReactNode } from 'react'
import {
  Button,
  type MessageApp,
  More,
  Quote,
  Transcript,
} from '@yaks/ui/parts'
import {
  type DatedRow,
  datedRows,
  type Line,
  type RowAs,
} from '@yaks/ux/conversation'
import type { ChatMark } from './operator-replies.ts'

export type ChatLine = Line & { chat?: ChatMark }
export type AppView = { slug: string; title?: string; origin?: MessageApp }

// The person's words a reply answers, a short quote that goes to them.
let quote = ({ to, quote }: ChatMark) =>
  to && quote
    ? h(
      Quote,
      { mod: 'short', href: '#row-' + to, className: 'OperatorReply_Quote' },
      h(Quote.Text, {}, quote),
      h(Quote.By, {}, 'You'),
    )
    : null

// Whether the last message drawn before a thread is the one it answers:
// passing its own earlier replies, drawn in it, and the lines that are no
// message (a step, a notice), which carry no mark or mark the work. Then the quote says
// nothing the page does not show already.
let follows = (shown: ChatLine[], thread: ChatLine[]) => {
  for (let i = shown.indexOf(thread.at(-1)!) - 1; i >= 0; i--) {
    let b = shown[i]
    if (b.chat && !b.chat.work && !thread.includes(b)) {
      return b.id == thread[0].chat?.to
    }
  }
  return false
}

/** Which folds the replies draw are open, each by its key: a thread's
 * replies, and a run of messages about other things. A fold the page holds
 * nothing of is as `otherwise` says. */
export type Folded = {
  open: (key: string, otherwise: boolean) => boolean
  toggle: (key: string, open: boolean) => void
}

// A fold that only opens and closes the rows after it, held as `folded`
// holds `key`.
let fold = (folded: Folded, key: string, open: boolean, summary: string) =>
  h(
    More,
    {
      mod: 'quiet',
      open,
      onToggle: (e: { currentTarget: { open: boolean } }) => {
        let opened = e.currentTarget.open
        if (opened != open) folded.toggle(key, opened)
      },
    },
    h(More.Summary, null, summary),
  )

// A thread: the words it answers quoted and its earlier replies folded, in a
// row before its replies' own rows, the earlier ones hidden while folded.
let drawThread = (
  lines: ChatLine[],
  row: DatedRow<Line>,
  focused: boolean,
  quoted: boolean,
  now: number,
  folded: Folded,
  divider?: ReactNode,
  { hidden }: RowAs = {},
): ReactNode[] => {
  let latest = lines.at(-1)!
  let { chat } = latest
  let key = replyKey(latest)
  let earlier = lines.slice(0, -1)
  let open = folded.open(key, focused)
  let said = chat && quoted ? quote(chat) : null
  let head = said || earlier.length
    ? h(
      Transcript.Row,
      {
        key,
        className: 'OperatorReply',
        'data-folded': hidden ? '' : undefined,
      },
      divider,
      said,
      earlier.length
        ? fold(folded, key, open, `${lines.length} replies`)
        : null,
    )
    : null
  return [
    head,
    ...datedRows(
      earlier,
      (b, time) => row(b, time, { hidden: hidden || !open }),
      now,
      latest.at,
    ),
    row(latest, head ? undefined : divider, { hidden }),
  ]
}

type Item = { line: ChatLine; thread?: ChatLine[]; at?: string }
let groupsOf = (lines: ChatLine[], app?: string) => {
  let byRequest = new Map<string, ChatLine[]>()
  for (let b of lines) {
    let to = b.chat?.to
    if (to == null) continue
    let thread = byRequest.get(to) ?? []
    thread.push(b)
    byRequest.set(to, thread)
  }
  let groups: { at?: string; items: Item[]; other: boolean }[] = []
  for (let b of lines) {
    let thread = b.chat?.to ? byRequest.get(b.chat.to) : undefined
    if (thread && thread.at(-1) != b) continue
    let item = { line: b, thread, at: b.at }
    let other = !!app && b.chat?.app != app
    let last = groups.at(-1)
    if (other && last?.other) last.items.push(item)
    else groups.push({ at: b.at, items: [item], other })
  }
  return groups.flatMap(({ at, items, other }) => {
    let count = other
      ? items.reduce(
        (sum, b) =>
          sum +
          (b.thread?.length ?? Number(!!b.line.chat && !b.line.chat.work)),
        0,
      )
      : 0
    return count ? [{ at, items, count }] : items.map((item) => ({
      at: item.at,
      items: [item],
      count: 0,
    }))
  })
}

let otherKey = (items: Item[]) => 'other-' + items[0].line.id
let replyKey = (line: ChatLine) => 'reply-' + (line.chat?.to ?? line.id)

/** Open the folds containing a message reached by its address. */
export let covering = (
  lines: ChatLine[],
  app: string | undefined,
  id: string,
): string[] => {
  for (let { items, count } of groupsOf(lines, app)) {
    let item = items.find(({ line, thread }) =>
      line.id == id || thread?.some((b) => b.id == id)
    )
    if (item) {
      return [
        ...count ? [otherKey(items)] : [],
        ...item.line.id != id ? [replyKey(item.line)] : [],
      ]
    }
  }
  return []
}

/** Thread and app grouping over the visible transcript, in display order.
 * Every line keeps its row in the one list whether an app is chosen or not,
 * and however its lines are threaded, so choosing one draws no line again: a
 * fold (a thread's earlier replies, a run of messages about other things) is
 * a row before the rows it folds, which stand hidden while it is closed. */
export let displayReplies = (
  shown: Line[],
  row: DatedRow<Line>,
  now: number,
  folded: Folded,
  app?: string,
): ReactNode[] => {
  let lines: ChatLine[] = shown
  let draw = ({ line, thread }: Item, divider?: ReactNode, as?: RowAs) =>
    thread
      ? drawThread(
        thread,
        row,
        !!app,
        !follows(lines, thread),
        now,
        folded,
        divider,
        as,
      )
      : row(line, divider, as)
  return datedRows(
    groupsOf(lines, app),
    ({ at, items, count }, time) => {
      if (!count) return draw(items[0], time)
      let key = otherKey(items)
      let open = folded.open(key, false)
      return [
        h(
          Transcript.Row,
          { key },
          time,
          fold(
            folded,
            key,
            open,
            `${count} message${count == 1 ? '' : 's'} about other things`,
          ),
        ),
        ...datedRows(
          items,
          (item, divider) => draw(item, divider, { hidden: !open }),
          now,
          at,
        ),
      ]
    },
    now,
    // A group's rows and a thread's, each in the one list.
  ).flat(2)
}

export let replyViews = (
  app: AppView,
  all: boolean,
  change: (all: boolean) => void,
) =>
  h(
    'div',
    {
      className: 'OperatorReply_Views',
      role: 'group',
      'aria-label': 'Conversation view',
    },
    h(Button, {
      type: 'button',
      mod: all ? undefined : 'quiet',
      'aria-pressed': String(all),
      onClick: () => change(true),
    }, 'All messages'),
    h(Button, {
      type: 'button',
      mod: all ? 'quiet' : undefined,
      'aria-pressed': String(!all),
      onClick: () => change(false),
    }, app.title || app.slug),
  )

export let replyStyle = h(
  'style',
  null,
  `
.OperatorReply_Views {
  display: flex;
  gap: .375rem;
  flex-wrap: wrap;
  position: sticky;
  top: var(--conversation-head, 0);
  z-index: 1;
  padding-block: .25rem;
  background: var(--bg);
}
.OperatorReply { min-width: 0; display: grid; gap: .25rem; }
.Transcript_Lines > .OperatorReply { margin-block-end: -.75rem; }
`,
)
