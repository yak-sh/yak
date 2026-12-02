import { createElement as h, type ReactNode } from 'react'
import { Button, More } from '@yaks/ui/parts'
import type { Line } from '@yaks/ux/conversation'
import type { ChatMark } from './operator-replies.ts'

export type ChatLine = Line & { chat?: ChatMark }
export type AppView = { slug: string; title?: string }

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
  row: (line: Line) => ReactNode,
  name: string,
  focused: boolean,
) => {
  let latest = lines.at(-1)!
  let { chat } = latest
  return h(
    'div',
    {
      key: `reply-${chat?.to ?? latest.id}`,
      className: 'OperatorReply',
    },
    chat ? quote(chat) : null,
    !focused && chat?.app ? h('small', null, chat.app) : null,
    lines.length > 1
      ? h(
        More,
        { mod: 'quiet', open: focused },
        h(More.Summary, null, `${lines.length} replies`),
        h(
          More.Body,
          null,
          lines.slice(0, -1).map((b) =>
            h('div', { key: b.id }, who(name), row(b))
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
  row: (line: Line) => ReactNode,
  name: string,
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
  let out: ReactNode[] = []
  let other: { id: string; node: ReactNode; count: number }[] = []
  let flush = () => {
    if (!other.length) return
    let count = other.reduce((sum, b) => sum + b.count, 0)
    if (count) {
      out.push(
        h(
          More,
          { key: 'other-' + other[0].id, mod: 'quiet' },
          h(
            More.Summary,
            null,
            `${count} message${count == 1 ? '' : 's'} about other things`,
          ),
          h(More.Body, null, other.map((b) => b.node)),
        ),
      )
    } else out.push(...other.map((b) => b.node))
    other = []
  }
  for (let b of lines) {
    let thread = b.chat?.to ? byRequest.get(b.chat.to) : undefined
    if (thread && thread.at(-1) != b) continue
    let node = thread
      ? drawThread(thread, row, name, !!app)
      : !app && b.chat?.app
      ? h('div', { key: b.id }, h('small', null, b.chat.app), row(b))
      : row(b)
    if (app && b.chat?.app != app) {
      other.push({ id: b.id, node, count: thread?.length ?? (b.chat ? 1 : 0) })
    } else {
      flush()
      out.push(node)
    }
  }
  flush()
  return out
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
