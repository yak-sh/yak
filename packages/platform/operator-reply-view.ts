import { createElement as h, type ReactNode } from 'react'
import { Button, type MessageApp, More } from '@yaks/ui/parts'
import { type DatedRow, datedRows, type Line } from '@yaks/ux/conversation'
import type { ChatMark } from './operator-replies.ts'

export type ChatLine = Line & { chat?: ChatMark }
export type AppView = { slug: string; title?: string; origin?: MessageApp }

let quote = ({ to, quote }: ChatMark) =>
  to && quote
    ? h('a', {
      href: '#row-' + to,
      className: 'OperatorReply_Quote',
    }, 'You · ' + quote)
    : null

let who = (name: string) =>
  h(
    'div',
    { className: 'OperatorReply_By' },
    h(
      'span',
      { className: 'OperatorReply_Mark', 'aria-hidden': 'true' },
      name.slice(0, 1),
    ),
    h('strong', null, name),
  )

let drawThread = (
  lines: ChatLine[],
  row: DatedRow<Line>,
  name: string,
  focused: boolean,
  now: number,
  divider?: ReactNode,
) => {
  let latest = lines.at(-1)!
  let { chat } = latest
  return h(
    'div',
    {
      key: `reply-${chat?.to ?? latest.id}`,
      className: 'OperatorReply',
    },
    divider,
    chat ? quote(chat) : null,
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
            (b, time) => h('div', { key: b.id }, time, who(name), row(b)),
            now,
            latest.at,
          ),
        ),
      )
      : null,
    who(name),
    row(latest),
  )
}

/** Thread and app grouping over the visible transcript, in display order. */
export let displayReplies = (
  shown: Line[],
  row: DatedRow<Line>,
  name: string,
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
      ? drawThread(thread, row, name, !!app, now, divider)
      : row(line, divider)
  let shownGroups = groups.flatMap(({ at, items, other }) => {
    let count = other
      ? items.reduce(
        (sum, b) => sum + (b.thread?.length ?? Number(!!b.line.chat)),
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
          'div',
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
    }, app.title || 'This app'),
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
.OperatorReply_Quote {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  color: var(--muted);
  font-size: var(--small);
}
.OperatorReply_By {
  display: flex;
  align-items: center;
  gap: .375rem;
  font-size: var(--small);
}
.OperatorReply_Mark {
  display: grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 50%;
  color: var(--bg);
  background: var(--accent);
}
`,
)
