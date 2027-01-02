import type { ReactNode } from 'react'
// The Operator chat page's conversation, drawn by @yaks/ux's `Conversation`
// on the server (./operator-view.ts `talk`) and again in the browser over what
// the server drew, as part of `_talk.js` (operator-rows.ts).
//
// The page holds the lines the server drew as it drew them, and a page graph
// (@yaks/client) that the entries its socket sends (operator-draw.ts `Lines`)
// are put into, with the reply being written and where its reader is
// (`Conversation{take, away}`) and which of its folds are open
// (`Disclosure{open}`). A line a step or a later read sent is drawn here from
// the entries it reads, as the server draws it. The lines the page opened with
// stay as the server drew them. The reply being written is a page-only
// row of the shape the harness streams one in
// (packages/harness/streaming_test.ts): an `output` whose `content` grows,
// drawn as a settled reply is.
//
// `Talk`, `heard`, `reread` and `prior` are pure; operator-talk-browser.ts
// reads what the server drew (`parsed`) and mounts it (`mountTalk`).
import { createElement as h } from 'react'
import type { ChatMark } from './operator-replies.ts'
import {
  type AppView,
  displayReplies,
  type Folded,
} from './operator-reply-view.ts'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  Conversation,
  conversationAt,
  type ConversationProps,
  conversingOf,
  type Line,
  TAKE,
} from '@yaks/ux/conversation'
import { State, StepLabel, Time, Transcript } from '@yaks/ui/parts'
import { HELD_UP } from '@yaks/session/now'
import { reached, STAGES } from './build-stages.ts'
import { OPERATOR } from './operator-tool-work.ts'
import {
  drawLines,
  type Line as Drawn,
  type Lines,
  put,
  runHolds,
  standsFor,
} from './operator-draw.ts'

/** A line as the page holds it: the entries it reads once a step has sent
 * it (`uses`), else as the server drew it (`html`); and whether it is the
 * person's own words, which the page never takes off. */
export type Kept = {
  id: string
  is?: Drawn['is']
  at?: string
  /** where it stands in the conversation's order (operator-draw.ts `Line`) */
  seq?: number
  uses?: string[]
  /** the entries it draws when it draws more than its own */
  of?: string[]
  html?: string
  chat?: ChatMark
  mine?: boolean
  /** a helper's row while the helper works (operator-draw.ts `put`) */
  live?: boolean
  transient?: boolean
  running?: true
  /** the earlier read it came in (`prior`), which a fold of it reads again */
  before?: string
}

/** What its lines are drawn with beside their entries: a frame's `Lines`
 * but its lines and entries, gathered from every frame. */
export type Beside = Omit<Lines, 'lines' | 'entries'>

/** The conversation as the page holds it. */
export type Held = {
  task: string
  /** the sequence the page's reads start after */
  from?: string
  /** the sequence its earliest lines start after, once earlier ones came
   * (`prior`): its next earlier read asks for those before it */
  back?: string
  /** what it is doing now, in words, and whether it is still at it */
  now: string
  pending: boolean
  /** the stages of a build its turn has reached (./build-stages.ts) */
  stages?: string[]
  /** what the yak beside the box shows (mascot.ts `Doing`) */
  doing?: string
  /** when the turn under way began (`turnOf`), for its time */
  since?: string
  /** how many lines came before those it holds */
  earlier: number
  more?: boolean
  lines: Kept[]
  beside: Beside
}

/** The conversation read again, or its earlier lines, as the page holds it,
 * with the entries its lines are drawn from. */
export type TalkRead = Held & { entries: Bundle[] }

/** A line of the conversation, and what it is when it is not the Operator's
 * words to the person: a step, a notice, their own words or a helper's row
 * (operator-draw.ts `Line`), and whether it is a helper's row while the
 * helper works. */
export type TalkLine = Line & Pick<Drawn, 'is' | 'live' | 'chat' | 'running'>

// The person's replies stay in order, even where the Operator's are threaded.
// Skip a redundant quote when the preceding message is already its source.
let quoted = (lines: TalkLine[], called = 'Operator') => {
  if (!lines.some((line) => line.chat?.replyTo)) return lines
  let previous: string | undefined
  return lines.map((line) => {
    let reply = line.chat?.replyTo
    let last = previous
    if (!line.transient && (!line.is || line.is == 'theirs')) {
      previous = line.id
    }
    return reply && !line.chat?.to && (reply.entity || reply.id != last)
      ? {
        ...line,
        replyTo: {
          id: reply.entity ? undefined : reply.id,
          text: reply.text,
          sender: reply.entity ? 'About' : reply.own ? 'You' : called,
          mine: true,
        },
      }
      : line
  })
}

// A message names the app it was said in, except in a view inside that app,
// where every line is said there.
let origins = (lines: TalkLine[], inside?: string) =>
  lines.map((line) => {
    let app = line.chat?.origin
    return app?.title && line.chat?.app != inside
      ? { ...line, origin: { app, mine: line.is == 'theirs' } }
      : line
  })

/** Whether a line arriving below a reader who scrolled up is news to them:
 * only what the Operator wrote to them, never a step it took or anything
 * else that lands folded. */
export let news = (line: TalkLine): boolean => line.is == null

/** What the conversation is drawn with, on the server and on the page. */
export type TalkProps = {
  task: string
  called?: string
  lines: TalkLine[]
  now: string
  pending: boolean
  doing?: string
  /** when the turn under way began (`turnOf`), for its time */
  since?: string
  from?: string | number
  earlier?: number
  more?: boolean
  e: Bundle
  onChange: (b: Bundle) => void
  /** the page graph's state, where its folds are open or closed */
  state?: (eid: string) => Bundle | undefined
  pane?: () => HTMLElement | null
  onReveal?: ConversationProps['onReveal']
  threaded?: { app?: AppView; onlyApp?: boolean }
  /** the stages of a build the turn has reached (./build-stages.ts) */
  stages?: string[]
  /** a visitor's first build, whose stages are drawn in place of every step,
   * notice and helper */
  visitor?: boolean
}

// The stages reached, the last of them under way.
let Making = ({ stages }: { stages: string[] }): ReactNode =>
  h(
    'div',
    { role: 'status', 'data-making': '', 'data-arrive': '' },
    stages.map((name, i) => {
      let s = STAGES[name]
      return i == stages.length - 1
        ? h(
          Transcript.Live,
          { key: name },
          h(StepLabel, { icon: s.icon }, s.doing),
        )
        : h(
          Transcript.Done,
          { key: name },
          h(StepLabel, { icon: s.icon }, s.done),
        )
    }),
  )

let capacityWait = (now: string) => now.startsWith('Waiting for capacity')

// What a visitor reads: the words said, and while it works the stages, or
// why it is held up.
let made = (
  { task, lines, now, pending, stages }: Pick<
    TalkProps,
    'task' | 'lines' | 'now' | 'pending' | 'stages'
  >,
): { lines: TalkLine[]; now: string } => {
  let said = lines.filter((l) => !l.is || l.is == 'theirs')
  // The work may be a fork's, going on after this turn's own reply.
  let working = pending || lines.some((l) => l.running)
  let heldUp = now.startsWith(HELD_UP) || capacityWait(now)
  return working && !heldUp
    ? {
      lines: [...said, {
        id: derivedEid(['Build stages', task].join('|')),
        node: h(Making, {
          stages: stages?.length ? stages : ['read'],
        }),
        transient: true,
        is: 'step',
      }],
      now: '',
    }
    : { lines: said, now: now.replace(OPERATOR, 'Your assistant') }
}

/** The page entity holding where `task`'s reader is. */
export let readerAt = (task: string): string => conversationAt('operator', task)

/** The page address of a conversation fold. */
export let replyFold = (task: string, key: string): string =>
  derivedEid(['Reply fold', task, key].join('|'))

/** The conversation: its lines, and under them what it is doing now, in
 * words and a breathing dot, the one place the page says it (the aside lists
 * only helpers); the yak beside the box shows it too. Beside the words it
 * says how long the step it is at has run (`since`, from `turnOf`), counted
 * up by the page's clock. A line under way (a step it is taking, a reply
 * being written) already says what it is doing,
 * so the words are left out while one shows and the turn is under way; a
 * helper's row is the helper's own work, not the conversation's, and leaves
 * them in. How many lines came
 * before those drawn is said on it (`data-earlier`), for the page. */
export let Talk = (
  {
    task,
    called,
    lines: held,
    now: doingNow,
    pending,
    doing,
    since,
    from,
    earlier = 0,
    more,
    threaded,
    stages,
    visitor,
    ...rest
  }: TalkProps,
): ReactNode => {
  let { lines, now } = visitor
    ? made({ task, lines: held, now: doingNow, pending, stages })
    : { lines: held, now: doingNow }
  let take = conversingOf(rest.e).take ?? TAKE
  let before = earlier +
    Math.max(0, lines.filter((l) => !l.transient).length - take)
  // A view inside an app shows that app's own messages, threads open.
  let inside = threaded?.onlyApp ? threaded.app?.slug : undefined
  // The folds the replies draw, open or closed in the page graph.
  let foldAt = (key: string) => replyFold(task, key)
  let folded: Folded = {
    open: (key, otherwise) =>
      (rest.state?.(foldAt(key))?.Disclosure as
        | { open?: boolean }
        | undefined)?.open ?? otherwise,
    toggle: (key, open) =>
      rest.onChange({ entity: { eid: foldAt(key) }, Disclosure: { open } }),
  }
  let display: ConversationProps['display'] = threaded
    ? (shown, row, now) => displayReplies(shown, row, now, folded, !!inside)
    : undefined
  return h(Conversation, {
    ...rest,
    ...threaded
      ? {
        display,
      }
      : {},
    lines: origins(quoted(lines, called), inside),
    news,
    earlier,
    more,
    now: now &&
        (capacityWait(now) ||
          !(pending && lines.some((l) => l.running || l.transient && !l.live)))
      ? h(
        State,
        pending ? { mod: 'active' } : {},
        h('span', { 'data-now': '' }, now),
        since
          ? h(
            'span',
            { 'data-since': '', 'aria-hidden': 'true' },
            ' · ',
            h(Time, { at: since, lasting: true, tabIndex: -1 }),
          )
          : null,
      )
      : undefined,
    'data-task': task,
    'data-called': called,
    'data-from': from,
    'data-pending': pending ? '' : undefined,
    'data-doing': pending ? doing : undefined,
    'data-turn-since': since,
    'data-stages': pending || held.some((l) => l.running)
      ? stages?.join(' ')
      : undefined,
    'data-earlier': before || undefined,
    'data-more': more ? '' : undefined,
  })
}

// A helper, by what started it, or the first thing it was told.
let helperKey = (h: Lines['helpers'][number]) =>
  h.call ?? h.session ?? h.entries[0]?.entity.eid

let kept = <K extends 'person' | 'called' | 'opens'>(
  key: K,
  now: Partial<Beside>,
  was: Beside,
) => {
  let value = now[key] ?? was[key]
  return value == null ? {} : { [key]: value }
}

/** What the page holds once a frame's lines have come, each put where it
 * goes (operator-draw.ts `put`) and drawn from its entries from now on, and
 * what they are drawn with gathered. A line of the person's own words stays
 * theirs, however it came. */
// The outside chats a page holds, with those a read sent over them: what the
// page holds of a chat (its lines once read whole, or that they could not be
// fetched) stays when a later read sends it without its lines, as a fold of
// another chat in its line does (yaks.app's operator-host.ts `opening`).
let threadsHeld = (
  was: Lines['threads'] = {},
  sent: Lines['threads'] = {},
): Lines['threads'] => {
  let threads = { ...was }
  for (let [notice, thread] of Object.entries(sent)) {
    threads[notice] = thread.lines ? thread : { ...was[notice], ...thread }
  }
  return threads
}

// What lines are drawn with, once more of it has come.
let gathered = (b: Beside, sent: Beside): Beside => {
  let helpers = new Map(b.helpers.map((h) => [helperKey(h), h]))
  for (let h of sent.helpers ?? []) helpers.set(helperKey(h), h)
  return {
    tools: { ...b.tools, ...sent.tools },
    steps: { ...b.steps, ...sent.steps },
    details: { ...b.details, ...sent.details },
    offers: { ...b.offers, ...sent.offers },
    instructions: { ...b.instructions, ...sent.instructions },
    threads: threadsHeld(b.threads, sent.threads),
    rooms: { ...b.rooms, ...sent.rooms },
    helpers: [...helpers.values()],
    ...b.ids || sent.ids ? { ids: { ...b.ids, ...sent.ids } } : {},
    ...b.files || sent.files ? { files: { ...b.files, ...sent.files } } : {},
    ...b.calls || sent.calls ? { calls: { ...b.calls, ...sent.calls } } : {},
    ...kept('person', sent, b),
    ...kept('called', sent, b),
    ...kept('opens', sent, b),
  }
}

export let heard = (was: Held, sent: Lines): Held => {
  let lines = [...was.lines]
  let drawn = new Map(drawLines(sent).map((l) => [l.id, l]))
  for (let { id, uses, of, live, chat } of sent.lines) {
    // Part of a run the page holds adds its steps to that run. A run held as
    // the server drew it has no entries here to add to: it stays while it has
    // every step and none was under way, else the part takes its place.
    let run = lines.find((l) =>
      l.id != id && runHolds(l, { id, of }) && !standsFor({ id, of })(l.id)
    )
    let part = drawn.get(id)
    if (
      run && !run.uses && !run.running && !run.transient && !part?.running &&
      (of ?? [id]).every((eid) => run.of!.includes(eid))
    ) continue
    if (run?.uses) {
      let { transient: _, running: __, ...rest } = run
      let whole: Kept = {
        ...rest,
        uses: [...new Set([...run.uses, ...uses])],
        of: [...new Set([...run.of!, ...of ?? [id]])],
        ...part?.tone == 'on' ? { transient: true } : {},
        ...part?.running ? { running: true } : {},
      }
      lines = lines.map((l) => l == run ? whole : l)
      continue
    }
    let is = drawn.get(id)?.is
    let theirs = is == 'theirs'
    // The line it is, or the one it took in, whose place it keeps.
    let was = run ?? lines.find((l) => l.id == id) ??
      lines.find((l) => standsFor({ id, of })(l.id))
    let line: Kept = {
      id,
      at: drawn.get(id)?.at,
      ...drawn.get(id)?.seq == null ? {} : { seq: drawn.get(id)!.seq },
      uses,
      ...is ? { is } : {},
      ...chat ? { chat } : {},
      ...of ? { of } : {},
      ...was?.mine || theirs ? { mine: true } : {},
      ...was?.before ? { before: was.before } : {},
      ...live ? { live } : {},
      ...drawn.get(id)?.tone == 'on' ? { transient: true } : {},
      ...drawn.get(id)?.running ? { running: true } : {},
      ...drawn.get(id)?.anchored ? { anchored: true } : {},
    }
    lines = run
      ? lines.map((l) => l == run ? line : l)
      : put(lines, line, theirs)
  }
  return { ...was, lines, beside: gathered(was.beside, sent) }
}

/** A read of the whole conversation over what the page held: the read's
 * lines, with each line the page held that the read does not answer for
 * kept where it was. A read answers for every line past where it starts
 * (`from`), and for none before its first line when it says earlier ones
 * came before it; the lines it holds from before that (an earlier read, or
 * an app's older exchanges, yaks.app's operator-host.ts `withAppHistory`) say nothing
 * of the rest. A held line that one of the read's draws within its own
 * (operator-draw.ts `standsFor`: a turn of a call, a run of steps) is that
 * line now. The person's own words it answers for and left out are put back
 * too (`missing`, which the tracker hears of). */
export let reread = (
  was: Held | null,
  read: Held,
): { held: Held; missing: string[] } => {
  if (!was || was.task != read.task) return { held: read, missing: [] }
  let lines = [...read.lines]
  let stands = new Map(lines.map((l) => [l, standsFor(l)]))
  // Where the line holding `id` is now, if any does.
  let place = (id: string) =>
    lines.findIndex((l) => l.id == id || stands.get(l)?.(id))
  let first = was.lines.findIndex((l) => place(l.id) >= 0)
  let starts = (read.more || read.earlier > 0) && first > 0 ? first : 0
  let answers = (line: Kept, i: number) =>
    i >= starts &&
    (read.from == null || line.seq == null || line.seq > Number(read.from))
  let missing: string[] = []
  let older = false
  was.lines.forEach((line, i) => {
    if (place(line.id) >= 0) return
    let answered = answers(line, i)
    if (answered && !line.mine) return
    if (answered) missing.push(line.id)
    else older = true
    let after = was.lines.slice(0, i).findLast((l) => place(l.id) >= 0)
    lines.splice(after ? place(after.id) + 1 : 0, 0, line)
  })
  let { more: _, back: __, ...newest } = read
  let start = older ? was : read
  return {
    held: {
      ...newest,
      lines,
      // A long turn's read can start after the words it answers.
      ...read.stages ? { stages: turnReached(was, read) } : {},
      earlier: start.earlier,
      ...start.more ? { more: true } : {},
      ...older && (was.back ?? was.from) != null
        ? { back: was.back ?? was.from }
        : {},
      from: was.from != null && read.from != null
        ? String(Math.min(Number(was.from), Number(read.from)))
        : was.from ?? read.from,
      beside: gathered(was.beside, read.beside),
    },
    missing,
  }
}

/** A read of the lines before those the page holds, which it asked for
 * before the sequence `before` (`?talk=…&before=`): its lines put in front
 * of them, each kept with where it was read for a fold of it to read again,
 * and whether there are earlier ones still. Where the page's reads begin
 * (`from`) stays, so a read again costs what it did before the reader went
 * back. */
export let prior = (was: Held, read: Held, before: string): Held => {
  if (was.task != read.task) return was
  let ids = new Set(was.lines.map((l) => l.id))
  let { more: _, ...held } = was
  return {
    ...held,
    beside: gathered(was.beside, read.beside),
    lines: [
      ...read.lines.filter((l) => !l.transient && !ids.has(l.id))
        .map((l) => ({ ...l, before })),
      ...was.lines,
    ],
    earlier: read.earlier,
    ...read.more ? { more: true } : {},
    ...read.from ?? was.back ? { back: read.from ?? was.back } : {},
  }
}

/** The conversation with what the person sent and no step or read has brought
 * yet drawn under its lines, doing `now` until one does. */
export let awaiting = (
  talk: Held,
  sent: Kept[],
  now = 'Sending…',
): Held => {
  let ids = new Set(talk.lines.flatMap((l) => [l.id, ...l.of ?? []]))
  let lines = sent.filter((l) => !ids.has(l.id))
  return {
    ...talk,
    lines: [...talk.lines, ...lines],
    ...talk.now || !now || !lines.length
      ? {}
      : { now, pending: true, stages: ['read'] },
  }
}

/** What the page holds once `ids` were removed from the conversation
 * (yaks.app's operator-remove.ts): those lines are no longer anyone's to see. */
export let removed = (held: Held, ids: string[]): Held => ({
  ...held,
  lines: held.lines.filter((l) => !ids.includes(l.id)),
})

/** The lines as {@link Talk} draws them: each a step or a read sent, from its
 * entries (`ent`) as the server draws it, and one held as the server drew it
 * as it is. The person's words sent with `files` the page holds (a page's
 * picture) stay drawn from their entry however the line comes back, so the
 * picture shown at once stays, never swapped for the server's copy. */
export let drawnFrom = (
  { lines, beside }: Pick<Held, 'lines' | 'beside'>,
  ent: (eid: string) => Bundle | undefined,
  files: NonNullable<Lines['files']> = {},
): TalkLine[] =>
  lines.map((line) => {
    let { id, of, live, transient, html, chat, at, seq, running } = line
    let props = {
      id,
      of,
      chat,
      at,
      seq,
      transient,
      running,
      ...live ? { live } : {},
    }
    let uses = line.uses ?? (files[id] && ent(id) ? [id] : undefined)
    if (!uses) return { ...props, html, is: line.is }
    let [drawn] = drawLines({
      ...beside,
      files: { ...beside.files, ...files },
      lines: [{ id, uses, of, chat }],
      entries: uses.flatMap((eid) => ent(eid) ?? []),
    })
    return {
      ...props,
      at: drawn?.at ?? at,
      seq: drawn?.seq ?? seq,
      node: drawn?.node ?? null,
      ...drawn?.is ? { is: drawn.is } : {},
    }
  })

// The stages reached so far: what is heard of one turn adds up, and the
// person's next words start again.
let turnReached = (
  was: Pick<Held, 'lines' | 'stages'>,
  now: Pick<Held, 'lines' | 'stages'>,
) => {
  let asked = (h: Pick<Held, 'lines'>) => h.lines.findLast((l) => l.mine)?.id
  let words = asked(now)
  return !words || words == asked(was)
    ? reached(was.stages, now.stages)
    : now.stages
}

/** What a step's frame (./operator-view.ts `frame`) says of a conversation. */
export type Stepped = {
  task: string
  lines?: Lines
  now?: string
  stages?: string[]
  doing?: string
  turn?: { since: string } | null
}

/** What the page holds once a step's frame came: its lines, and what the
 * conversation is doing now, unless a reply is still being written
 * (`typing`), which says that itself. */
export let stepped = (was: Held, step: Stepped, typing = false): Held => {
  if (step.task != was.task || !step.lines) return was
  let next = heard(was, step.lines)
  if (typing) return next
  let written = typingAt(was.task)
  return {
    ...next,
    lines: next.lines.filter((l) => l.id != written),
    now: step.now ?? '',
    pending: !!step.now,
    ...step.doing ? { doing: step.doing } : {},
    since: step.turn?.since,
    stages: turnReached(was, { ...next, stages: step.stages }),
  }
}

/** The page-only row of the reply being written in `task`. */
export let typingAt = (task: string): string =>
  derivedEid(['Operator reply being written', task].join('|'))
