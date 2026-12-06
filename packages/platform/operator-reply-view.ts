import { createElement as h, type ReactNode } from 'react'
import {
  Button,
  type MessageApp,
  More,
  Quote,
  Transcript,
} from '@yaks/ui/parts'
import { type DatedRow, datedRows, type Line } from '@yaks/ux/conversation'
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

let drawThread = (
  lines: ChatLine[],
  row: DatedRow<Line>,
  focused: boolean,
  quoted: boolean,
  now: number,
  divider?: ReactNode,
) => {
  let latest = lines.at(-1)!
  let { chat } = latest
  return h(
    Transcript.Row,
    {
      key: `reply-${chat?.to ?? latest.id}`,
      className: 'OperatorReply',
    },
    divider,
    chat && quoted ? quote(chat) : null,
    lines.length > 1
      ? h(
        More,
        { mod: 'quiet', open: focused },
        h(More.Summary, null, `${lines.length} replies`),
        h(
          More.Body,
          null,
          datedRows(
            lines.slice(0, -1),
            (b, time) => h('div', { key: b.id }, time, row(b)),
            now,
            latest.at,
          ),
        ),
      )
      : null,
    row(latest),
  )
}

/** Thread and app grouping over the visible transcript, in display order. */
export let displayReplies = (
  shown: Line[],
  row: DatedRow<Line>,
  now: number,
  app?: string,
): ReactNode[] => {
  let lines: ChatLine[] = shown
  let byRequest = new Map<string, ChatLine[]>()
  for (let b of lines) {
    let to = b.chat?.to
    if (to == null) continue
    let thread = byRequest.get(to) ?? []
    thread.push(b)
    byRequest.set(to, thread)
  }
  type Item = { line: ChatLine; thread?: ChatLine[]; at?: string }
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
  let draw = ({ line, thread }: Item, divider?: ReactNode) =>
    thread
      ? drawThread(thread, row, !!app, !follows(lines, thread), now, divider)
      : row(line, divider)
  let shownGroups = groups.flatMap(({ at, items, other }) => {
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
  return datedRows(
    shownGroups,
    ({ at, items, count }, time) =>
      count
        ? h(
          Transcript.Row,
          { key: 'other-' + items[0].line.id },
          time,
          h(
            More,
            { mod: 'quiet' },
            h(
              More.Summary,
              null,
              `${count} message${count == 1 ? '' : 's'} about other things`,
            ),
            h(More.Body, null, datedRows(items, draw, now, at)),
          ),
        )
        : draw(items[0], time),
    now,
  )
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
  top: 0;
  z-index: 1;
  padding-block: .25rem;
  background: var(--bg);
}
.OperatorReply { min-width: 0; display: grid; gap: .25rem; }
`,
)
