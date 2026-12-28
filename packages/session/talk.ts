/**
 * A session drawn as its conversation, wherever a host asks the registry for
 * its `Conversation` view: it asks for the session's newest entries, makes
 * them lines with `joined`, draws each with the kinds of ./conversation.ts,
 * and hands them to @yaks/ux's `Conversation`, which holds where its reader is
 * and asks for earlier ones. Each line links to its entry's own page, where
 * the entry is read as it was stored. A page puts what is its own around it,
 * reads the same entries with {@link useEntries}, and may stand `notes` of its
 * own among the lines, each where its time falls. A host with words of its own
 * (the Operator's) registers a more specific `Conversation` view of its own.
 *
 * @module
 */

import { createElement as h, type JSX, type ReactNode, useRef } from 'react'
import { parse } from '@yaks/query/core'
import type { Bundle, Io, Props, View } from '@yaks/inspect'
import { define, type Registry } from '@yaks/render'
import * as ui from '@yaks/ui'
// @ts-types="@yaks/ui/lucide"
import ScanSearch from 'lucide/dist/esm/icons/scan-search.mjs'
import { Conversation, conversationAt } from '@yaks/ux'
import { conversingOf, type Line, TAKE } from '@yaks/ux/conversation'
import { markdown } from '@yaks/ui/prose'
import {
  draw,
  type Kind,
  kind,
  kinds,
  lazyStep,
  type Said,
  step,
} from './conversation.ts'
import { joined, type Named, namer, type Names } from './conversation-data.ts'
import { CALL, ENTRY } from './native.ts'
import { SESSION } from './comp.ts'
import { openCalls, statusOf } from './state.ts'

type Comp = Record<string, unknown>
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let body = (b: Bundle) => String(comp(b, 'content')?.body ?? '')
let seqOf = (b: Bundle) => Number(comp(b, ENTRY)?.seq ?? 0)

/** What it asks for: the session's newest entries, `limit` of them. */
export let asked = (session: string, limit: number): string =>
  `.${ENTRY}.session=${session}&*&.order=-${ENTRY}.seq&.limit=${limit}`

/** How many entries are asked for at a time. */
export let PAGE = 200

/** How many entries to ask for to draw `take` lines, in whole pages: a call
 * and its result are one line, and some entries draw none.
 *
 * ```ts
 * import { pageFor } from './talk.ts'
 * import { equal } from '@yaks/testing'
 * equal([40, 80, 120].map(pageFor), [200, 200, 400])
 * ```
 */
export let pageFor = (take: number): number =>
  Math.ceil(take * 2.5 / PAGE) * PAGE

/** `now` with what `was` held before it, where the two meet: a reader up in
 * the transcript keeps the lines they read as newer entries push them out of
 * the page asked for. */
export let extended = (was: Bundle[], now: Bundle[]): Bundle[] =>
  !now.length || !was.length || seqOf(was.at(-1)!) < seqOf(now[0])
    ? now
    : [...was.filter((b) => seqOf(b) < seqOf(now[0])), ...now]

/** A session's entries as its conversation holds them, oldest first. */
export type Entries = {
  rows: Bundle[]
  ready: boolean
  /** there may be earlier ones */
  more: boolean
  /** why they could not be read, and how to ask again */
  error?: string
  retry?: () => void
}

/** Where the page graph holds `session`'s reader: one place for its own frame
 * and one for where it stands in a page's `flow`, which start differently. */
export let readerAt = (session: string, flow?: boolean): string =>
  conversationAt(flow ? 'session flow' : 'session', session)

/** The entries `session`'s conversation is drawn from: a hook. A page's parts
 * around a conversation read them here too, and share its one query. */
export let useEntries = (
  io: Io,
  session: string,
  { flow }: Pick<TalkCtx, 'flow'> = {},
): Entries => {
  let { take = TAKE, away } = conversingOf(
    io.state(readerAt(session, flow)),
  )
  let limit = pageFor(take)
  let got = io.ask({ entries: asked(session, limit) }).entries
  let kept = useRef({ session, rows: [] as Bundle[] })
  let was = kept.current.session == session ? kept.current.rows : []
  let now = (got?.rows ?? []).toSorted((a, b) => seqOf(a) - seqOf(b))
  // A larger page is a new question: what is shown stays until it answers.
  let rows = !got?.ready
    ? now.length > was.length ? now : was
    : away
    ? extended(was, now)
    : now
  kept.current = { session, rows }
  return {
    rows,
    ready: !!got?.ready,
    more: !!rows.length &&
      (!got?.ready || now.length >= limit),
    error: got?.error,
    retry: got?.retry,
  }
}

/** The bundle a person's words become when said to `session`. A model runs a
 * turn on them with `using`. */
export let saying = (
  eid: string,
  session: string,
  text: string,
  using?: Comp,
): Bundle => ({
  entity: { eid },
  [ENTRY]: { session },
  content: { body: text },
  ...(using ? { using } : {}),
})

// Words the host put before the model, which no person said: a step that opens
// on them. An entry that is also something else is drawn as that.
let OTHER = ['output', 'result', 'refusal', 'exception', 'failed', 'stop']
let gist = (text: string) => {
  let line = text.trim().split('\n')[0]
  return line.length > 90 ? line.slice(0, 90) + '…' : line
}
let told = (
  match: string,
  name: string,
  says = false,
  drawn = lazyStep,
): Kind =>
  kind(
    match,
    (b): Said | undefined =>
      !body(b).trim() || OTHER.some((c) => b[c]) ? undefined : {
        node: drawn(
          'read',
          says ? `${name}: ${gist(body(b))}` : name,
          '',
          markdown(body(b)),
        ),
        text: body(b),
        is: 'step',
      },
  )

let kindsBy = (drawn: typeof lazyStep): Registry<Kind> =>
  define<Kind>([
    told(
      `.${ENTRY}&.checkpoint`,
      'Summarized the conversation so far',
      false,
      drawn,
    ),
    told('.prompt', 'Read its instructions', false, drawn),
    told('.system', 'System', true, drawn),
    told('.notice', 'Context', true, drawn),
    ...kinds.renderers,
  ])

/** The kinds of line an agent's session has: every transcript's, and what the
 * host told the model. */
export let sessionKinds: Registry<Kind> = kindsBy(lazyStep)

// The same, each fold holding its inside before it is opened.
let wholeKinds = kindsBy(step)

/** What a call was for, in a line: what its caller said of it, else its
 * command, else its first words.
 *
 * ```ts
 * import { subject } from './talk.ts'
 * import { equal } from '@yaks/testing'
 * equal(subject({ command: 'git status', timeout: 5 }), 'git status')
 * equal(subject({ command: 'ls', description: 'List files' }), 'List files')
 * equal(subject({ path: 'notes.md' }), 'notes.md')
 * equal(subject({ limit: 5 }), '')
 * ```
 */
export let subject = (args: Comp = {}): string => {
  let said = [args.description, args.command, ...Object.values(args)]
    .map((v) => Array.isArray(v) ? v.join(' ') : v)
    .find((v) => typeof v == 'string' && v.trim())
  return gist(String(said ?? ''))
}

// A tool with no title or step of its own (a shell, an imported transcript's)
// is said with what it was called with: "Shell: git status".
let telling = (names: Names, declared: (tool: string) => boolean): Names =>
(
  tool,
  args,
) => {
  let said = names(tool, args)
  let of = declared(tool) ? '' : subject(args)
  return of
    ? {
      ...said,
      doing: `${said.doing.replace(/…$/, '')}: ${of}`,
      done: `${said.done}: ${of}`,
      icon: args?.command ? 'run' : said.icon,
    }
    : said
}

/** What a page stands among the lines, by the moment it was said. */
export type Note = { id: string; at?: string; node: ReactNode }

/** `notes` among `lines`, each ahead of the first line said after it.
 *
 * ```ts
 * import { woven } from './talk.ts'
 * import { equal } from '@yaks/testing'
 * let at = (id: string, at?: string) => ({ id, at, node: id })
 * equal(
 *   woven([at('a', '1'), at('b'), at('c', '3')], [at('n', '2'), at('z', '9')])
 *     .map((l) => l.id),
 *   ['a', 'b', 'n', 'c', 'z'],
 * )
 * ```
 */
export let woven = (lines: Line[], notes: Note[]): Line[] => {
  let left = notes.toSorted((a, b) => (a.at ?? '') < (b.at ?? '') ? -1 : 1)
  let out = lines.flatMap((line) => {
    let n = line.at ? left.findIndex((note) => (note.at ?? '') > line.at!) : 0
    return [...left.splice(0, n < 0 ? left.length : n), line]
  })
  return [...out, ...left]
}

/** What a page draws a session's conversation with. */
export type TalkCtx = {
  notes?: Note[]
  /** Wrap an entry's rendered line with controls supplied by the host. */
  entryFrame?: (line: ReactNode, entry: Bundle, result?: Bundle) => ReactNode
  /** among a page's other parts (@yaks/ux `Conversation`) */
  flow?: boolean
}

/** What the model request that made an entry came to: its model, by `name`,
 * its price and its tokens. Nothing for an entry no request made, or one whose
 * request is not at hand.
 *
 * ```ts
 * import { requested } from './talk.ts'
 * import { equal } from '@yaks/testing'
 * let ask = {
 *   entity: { eid: 'a' },
 *   ask: { to: 'm' },
 *   cost: { dollars: 0.0123 },
 *   usage: { input_tokens: 1200, cached_tokens: 1000, output_tokens: 80 },
 * }
 * equal(requested(ask, () => 'gpt'), [
 *   'gpt',
 *   '$0.0123',
 *   '1200 tokens in',
 *   '1000 cached',
 *   '80 out',
 * ])
 * equal(requested({ ...ask, cost: undefined, usage: undefined }, () => 'gpt'), [
 *   'gpt',
 *   'price not recorded',
 * ])
 * equal(requested(undefined, () => 'gpt'), [])
 * ```
 */
export let requested = (
  ask: Bundle | undefined,
  name: (model: string) => string,
): string[] => {
  if (!ask) return []
  let model = modelOf(ask), cost = comp(ask, 'cost')?.dollars
  let usage = comp(ask, 'usage')
  let count = (n: unknown, of: string) => n == null ? [] : [`${n} ${of}`]
  return [
    ...model ? [name(model)] : [],
    cost == null ? 'price not recorded' : `$${cost}`,
    ...count(usage?.input_tokens, 'tokens in'),
    ...count(usage?.cached_tokens, 'cached'),
    ...count(usage?.output_tokens, 'out'),
  ]
}
let modelOf = (ask: Bundle) =>
  String(comp(ask, 'using')?.model ?? comp(ask, 'ask')?.to ?? '')
let sourceOf = (b: Bundle) =>
  String((comp(b, 'output') ?? comp(b, CALL))?.source ?? '')

// A line, with the way to its entry's page beside it, whose tip says what the
// request that made it came to.
let framed = (
  io: Pick<Io, 'link'>,
  b: Bundle,
  said: Said,
  came: string[],
): ReactNode =>
  h(
    ui.Transcript.Entry,
    { as: ui.Reveal, mod: [said.is, 'actions'] },
    h(ui.Transcript.Subject, { tabIndex: -1 }, said.node),
    h(
      ui.Transcript.Actions,
      {},
      h(
        ui.Menu.More,
        {
          as: 'a',
          href: io.link(b.entity.eid),
          'aria-label': `Open entry ${seqOf(b)}`,
          'data-tip': [`Entry ${seqOf(b)}`, ...came].join(' · '),
        },
        h(ui.Icon, { of: ScanSearch }),
      ),
    ),
  )

// What a working session waits on, in words.
let waiting = (rows: Bundle[], names: Names): string => {
  let call = comp(openCalls(rows).at(-1), CALL)
  return call
    ? names(String(call.to), call.args as Comp).doing
    : statusOf(rows) == 'pending'
    ? 'Waiting to start…'
    : 'Thinking…'
}

/** The entities `rows` are said with, by eid: each tool by its title, the
 * agent by the persona it wears, and each request by its model. */
export let namedIn = (e: Bundle, rows: Bundle[]): string[] => {
  let persona = comp(e, SESSION)?.persona as string | undefined
  let tools = rows.flatMap((b) => b[CALL] ? [String(comp(b, CALL)!.to)] : [])
  let models = rows.flatMap((b) => b.ask ? [modelOf(b)] : [])
  return [
    ...persona ? [persona] : [],
    ...[...new Set(tools)].slice(-60),
    ...new Set(models.filter(Boolean)),
  ]
}

/** How calls read, from the rows of the tools they name ({@link namedIn}). */
export let namesFrom = (named: Bundle[]): Names => {
  let tools = Object.fromEntries(
    named.flatMap((b) => b.tool ? [[b.entity.eid, b.tool as Named]] : []),
  )
  return telling(
    namer({ tools }),
    (t) => !!(tools[t]?.title || tools[t]?.step),
  )
}

/** What a session's conversation is drawn from, however it was read. */
export type TalkedProps = TalkCtx & {
  e: Bundle
  rows: Bundle[]
  /** the rows {@link namedIn} names */
  named: Bundle[]
  /** whether it is at work */
  live: boolean
  /** there may be earlier entries */
  more?: boolean
  /** what stands before the lines */
  above?: ReactNode
  /** draw every fold's inside, for a page no script opens them on */
  whole?: boolean
  io: Pick<Io, 'link' | 'name' | 'state' | 'set'>
}

/** A session's entries, each line drawn as every transcript draws it. */
export let Talked = (
  {
    e,
    rows,
    named,
    live,
    more,
    above,
    whole,
    notes = [],
    flow,
    entryFrame,
    io,
  }: TalkedProps,
): JSX.Element => {
  let session = e.entity.eid
  let persona = comp(e, SESSION)?.persona as string | undefined
  // A request is an entry of the session too, so what it cost is at hand.
  let asks = new Map(
    rows.flatMap((b) => b.ask ? [[b.entity.eid, b] as const] : []),
  )
  let byId = new Map(named.map((b) => [b.entity.eid, b]))
  let names = namesFrom(named)
  let who = comp(byId.get(persona ?? ''), 'doc')?.title as string | undefined
  let replies = new Set<string>()
  let lines = joined(rows).flatMap(({ entry, result }): Line[] => {
    let said = draw(whole ? wholeKinds : sessionKinds, entry, {
      result,
      names,
      who,
    })
    if (!said) return []
    let id = entry.entity.eid
    if (!said.is) replies.add(id)
    let line = framed(
      io,
      entry,
      said,
      requested(
        asks.get(sourceOf(entry)),
        (m) => String(comp(byId.get(m), 'model')?.name ?? io.name(m)),
      ),
    )
    return [{
      id,
      at: comp(entry, 'created')?.at as string | undefined,
      seq: seqOf(entry),
      node: entryFrame ? entryFrame(line, entry, result) : line,
      // A call a session left unanswered as it ended is under way no more.
      transient: live && said.tone == 'on',
    }]
  })
  let at = readerAt(session, flow)
  let state = io.state(at) ?? { entity: { eid: at } }
  // A note from before the entries loaded so far waits for its own.
  let from = more ? comp(rows[0], 'created')?.at as string | undefined : ''
  let among = notes.filter((n) => !from || (n.at ?? '') >= from)
  return h(Conversation, {
    e: state,
    onChange: (b) => io.set([b]),
    state: io.state,
    lines: woven(lines, among),
    more,
    flow,
    news: (line) => replies.has(line.id),
    beforeLines: above,
    now: live && rows.length && !lines.some((l) => l.transient)
      ? waiting(rows, names)
      : undefined,
  })
}

// The session's entries, asked for and kept live by its host.
let Talk = ({ e, io, ctx }: Props): JSX.Element => {
  let { notes, flow, entryFrame } = ctx as TalkCtx
  let { rows, ready, more, error, retry } = useEntries(io, e.entity.eid, {
    flow,
  })
  let ids = namedIn(e, rows)
  let { named } = io.ask(
    ids.length ? { named: `.entity.eid=${ids.join(',')}&*` } : {},
  )
  let live = ['running', 'pending'].includes(
    String(comp(e, SESSION)?.status ?? ''),
  )
  let above = error
    ? h(
      ui.ErrorNotice,
      null,
      `The entries could not load. ${error} `,
      retry &&
        h(ui.Button, { type: 'button', mod: 'quiet', onClick: retry }, 'Retry'),
    )
    : rows.length
    ? undefined
    : !ready
    ? h(ui.Loading, {}, 'Loading entries…')
    : h(ui.Transcript.Status, {}, live ? 'No entries yet.' : 'No entries.')
  return h(Talked, {
    e,
    rows,
    named: named?.rows ?? [],
    live,
    more,
    above,
    notes,
    flow,
    entryFrame,
    io,
  })
}

/** A session as its conversation. */
export let conversationViews: View[] = [
  { view: 'Conversation', match: parse(`.${SESSION}`), Render: Talk },
]
