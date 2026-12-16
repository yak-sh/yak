import { createElement as h, type ReactNode } from 'react'
import { type MessageApp, More, Transcript } from '@yaks/ui/parts'
import { type DatedRow, datedRows, type Line } from '@yaks/ux/conversation'
import type { ChatMark } from './operator-replies.ts'

export type ChatLine = Line & { chat?: ChatMark }
export type AppView = { slug: string; title?: string; origin?: MessageApp }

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
 * replies. A fold the page holds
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

// Keep one quote with the first visible reply as the thread opens or closes.
let drawThread = (
  lines: ChatLine[],
  row: DatedRow<Line>,
  focused: boolean,
  quoted: boolean,
  now: number,
  folded: Folded,
  divider?: ReactNode,
): ReactNode[] => {
  let latest = lines.at(-1)!
  let { chat } = latest
  let key = replyKey(latest)
  let earlier = lines.slice(0, -1)
  let open = folded.open(key, focused)
  let first = open ? lines[0] : latest
  let answer = (line: ChatLine): Line =>
    quoted && line == first && chat?.to && chat.quote
      ? { ...line, replyTo: { id: chat.to, sender: 'You', text: chat.quote } }
      : line
  let head = earlier.length
    ? h(
      Transcript.Row,
      { key, mod: 'thread' },
      divider,
      fold(folded, key, open, `${lines.length} replies`),
    )
    : null
  return [
    head,
    ...datedRows(
      earlier,
      (b, time) => row(answer(b), time, { hidden: !open }),
      now,
      latest.at,
    ),
    row(answer(latest), head ? undefined : divider),
  ]
}

type Item = { line: ChatLine; thread?: ChatLine[]; at?: string }

// Each line once, a thread of replies drawn at its newest.
let itemsOf = (lines: ChatLine[]): Item[] => {
  let byRequest = new Map<string, ChatLine[]>()
  for (let b of lines) {
    let to = b.chat?.to
    if (to == null) continue
    let thread = byRequest.get(to) ?? []
    thread.push(b)
    byRequest.set(to, thread)
  }
  return lines.flatMap((b) => {
    let thread = b.chat?.to ? byRequest.get(b.chat.to) : undefined
    return thread && thread.at(-1) != b ? [] : [{ line: b, thread, at: b.at }]
  })
}

let replyKey = (line: ChatLine) => 'reply-' + (line.chat?.to ?? line.id)

/** Open the folds containing a message reached by its address. */
export let covering = (lines: ChatLine[], id: string): string[] => {
  for (let { line, thread } of itemsOf(lines)) {
    if (line.id != id && thread?.some((b) => b.id == id)) {
      return [replyKey(line)]
    }
  }
  return []
}

/** Thread grouping over the visible transcript, in display order. Every
 * line keeps its row in the one list however its lines are threaded, so
 * opening a thread draws no line again: a thread's earlier replies fold
 * under a row before them, which stand hidden while it is closed. A
 * `focused` view (one app's own messages) opens its threads. */
export let displayReplies = (
  shown: Line[],
  row: DatedRow<Line>,
  now: number,
  folded: Folded,
  focused = false,
): ReactNode[] => {
  let lines: ChatLine[] = shown
  return datedRows(
    itemsOf(lines),
    ({ line, thread }, time) =>
      thread
        ? drawThread(
          thread,
          row,
          focused,
          !follows(lines, thread),
          now,
          folded,
          time,
        )
        : row(line, time),
    now,
  ).flat()
}
