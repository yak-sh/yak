import { now, ordered, turnOf } from '@yaks/session/now'
import type { Bundle } from '@yaks/graph/bundle'
import { define } from '@yaks/render'
import { namer } from '@yaks/session/conversation-data'
import {
  DEBUG,
  type Lines,
  lines,
  type OpenedFold,
  PERSON,
  standsFor,
  wire,
} from './operator-draw.ts'
import { margins, metadata } from './operator-metadata.ts'
import {
  drawHelper,
  drawSeen,
  type HelperPicture,
  type SeenPicture,
} from './operator-picture.ts'
import type { TalkRead } from './operator-conversation.ts'
import { talk, talkRead } from './operator-view.ts'
import { type OperatorAside } from './operator-aside.ts'
import {
  activeWork,
  activitySteps,
  OPERATOR,
  workNames,
} from './operator-tool-work.ts'
import { CONVERSATION } from './talk-views.ts'

/** Entries and related graph data for a conversation. Only the runtime
 * serving the page decides how they become HTML and wire rows. */
export type ConversationPicture = {
  task: string
  title: string | { person: string | null } | { summary: true } | null
  entries: Bundle[]
  arriving?: Bundle[]
  waiting?: Bundle[]
  capacity?: string
  seen: SeenPicture
  /** the helpers only the aside lists: no drawn line started them */
  beside?: HelperPicture[]
  self?: HelperPicture | null
  debug?: { checkpoints: Bundle[]; asks: Bundle[]; models: Bundle[] }
  page: { take?: number; more?: boolean; from?: number; all?: boolean }
  at: number
  fold?: OpenedFold
  lines?: boolean
  /** answered as data for the page (operator-view.ts `talkRead`), not HTML */
  data?: boolean
}

let drawing = (picture: ConversationPicture) => {
  let { entries, debug } = picture
  let shown = [...entries, ...picture.arriving ?? []]
  let seen = drawSeen(picture.seen)
  let names = namer(seen)
  let view = define(
    debug
      ? [
        ...DEBUG,
        margins(metadata(entries, debug.checkpoints, debug.asks, debug.models)),
      ]
      : PERSON,
  )
  return { shown, seen, names, rows: lines(shown, names, seen, view) }
}

/** Entry ids for the row a reader is opening, so the store hydrates only
 * that row's outside chats. A row may have joined a run since it was read. */
export let foldSources = (picture: ConversationPicture): string[] => {
  let { fold } = picture
  if (!fold) return []
  let { rows } = drawing(picture)
  return rows.find((row) => standsFor(row)(fold.line))?.uses ?? []
}

let titleOf = (title: ConversationPicture['title']): string =>
  typeof title == 'string'
    ? title
    : title && 'person' in title
    ? `Conversation with ${title.person ?? 'someone'}`
    : title?.summary
    ? 'Context summary'
    : CONVERSATION

let pageOf = (
  picture: ConversationPicture,
  { shown, names, seen, rows }: ReturnType<typeof drawing>,
) => {
  let { task, entries, self, page, at } = picture
  let working = [...entries, ...picture.waiting ?? []]
  let own = self && drawHelper(self, names)
  let work = activeWork([
    ...activitySteps(entries, names),
    ...(seen.helpers ?? []).flatMap((one) => one.work ?? []),
    ...picture.beside?.flatMap((one) => activitySteps(one.entries, names)) ??
      [],
  ])
  let aside: OperatorAside = {
    active: work,
    turn: self === undefined
      ? turnOf(working, workNames(names), undefined, OPERATOR)
      : null,
    helpers: ordered(
      [
        ...(seen.helpers ?? []).flatMap((h) => h.line ? [h.line] : []),
        ...(picture.beside ?? []).map((h) => drawHelper(h, names)),
      ],
      undefined,
      at,
    ),
    ...own ? { self: own } : {},
  }
  let about = { entity: { eid: task } }
  let window = {
    drawn: rows,
    take: page.all ? Math.max(page.take ?? 0, rows.length) : page.take,
    from: page.from,
    more: page.more,
    capacity: picture.capacity,
  }
  return {
    title: titleOf(picture.title),
    ...picture.data
      ? {
        html: '',
        read: talkRead(about, working, names, seen, { ...window, shown }),
      }
      : { html: talk(about, working, names, seen, window) },
    now: picture.capacity ??
      now(working, workNames(names), true, undefined, OPERATOR),
    aside,
  }
}

let linesOf = (
  { shown, seen, rows }: ReturnType<typeof drawing>,
  only?: string,
) =>
  wire(
    only == null ? rows : rows.filter((row) => standsFor(row)(only)),
    shown,
    seen,
  )

/** Render a local page reader; its accessor can select rows from the same draw. */
export let drawConversation = (picture: ConversationPicture): {
  title: string
  html: string
  now: string
  aside: OperatorAside
  lines: (only?: string) => Lines
} => {
  let drawn = drawing(picture)
  return { ...pageOf(picture, drawn), lines: (only) => linesOf(drawn, only) }
}

/** The private renderer's JSON answer, with wire rows for the iOS reader or
 * just the requested row when opening a fold. */
export let conversationDrawing = (picture: ConversationPicture): {
  title?: string
  html?: string
  read?: TalkRead
  now?: string
  aside?: OperatorAside
  lines?: Lines
} => {
  let drawn = drawing(picture)
  if (picture.fold) return { lines: linesOf(drawn, picture.fold.line) }
  return {
    ...pageOf(picture, drawn),
    ...picture.lines ? { lines: linesOf(drawn) } : {},
  }
}
