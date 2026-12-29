// Any session's page, read from its graph and drawn whole on the server, so it
// opens with no script: `readPage` reads it as one reader sees it, `drawPage`
// makes the document. ./routes.ts serves it at {@link PAGE_PATH}.
import { createElement as h } from 'react'
import { markup } from '@yaks/html'
import { esc } from '@yaks/html/escape'
import { Host } from '@yaks/markdown'
import { labelOf } from '@yaks/model'
import { line, sub } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph, ReadOpts } from '@yaks/graph'
import { Button, Notice, Transcript } from '@yaks/ui/parts'
import { helping } from './children.ts'
import { NOT_INPUT, opening } from './conversation-data.ts'
import { sessionTitle } from './name.ts'
import {
  type Aside,
  type HelperLine,
  helperLine,
  KEPT,
  ordered as listed,
  type Place,
  standingIn,
  turnOf,
} from './now.ts'
import { PAGE_PATH } from './page-path.ts'
import { dispatchStatus } from './place.ts'
import { marksRead, statusEntries } from './reach.ts'
import { ordered, seqOf } from './state.ts'
import { namedIn, namesFrom, PAGE, Talked } from './talk.ts'
import { SessionPage } from './ui.ts'
import { sessionFor } from './who.ts'

/** How many helpers a page lists. */
let HELPERS = 8

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let at = (b: Bundle | undefined) => String(comp(b, 'created')?.at ?? '')
let href = (eid: Eid) => `${PAGE_PATH}/${encodeURIComponent(eid)}`

// What a page reads of a session's own row: never `session` whole, whose
// status is computed from its transcript.
let FIELDS = [
  'session.id',
  'session.persona',
  'session.operator',
  'doc.title',
  'brief.text',
  'created.at',
  'spawned.parent',
  'fork.request',
  'dispatch',
  'waiting',
  'admitted',
]
let fields = (g: Graph) => FIELDS.filter((f) => g.vocab.comp(f.split('.')[0]))

/** `g` as one reader sees it: every read it answers is theirs. */
export let seenBy = (g: Graph, reader: ReadOpts): Graph => ({
  ...g,
  read: ((q, o) => g.read(q, { ...o, ...reader })) as Graph['read'],
  rows: ((q, o) => g.rows(q, { ...o, ...reader })) as Graph['rows'],
  get:
    ((ids, comps, o) => g.get(ids, comps, { ...o, ...reader })) as Graph['get'],
})

/** A session as its page draws it. */
export type PageRead = {
  session: Bundle
  title: string
  parent?: { title: string; href: string }
  /** the entries shown, oldest first, and whether there are earlier ones */
  rows: Bundle[]
  more: boolean
  /** the page starts before this sequence rather than at the newest */
  before?: number
  /** the rows of what the entries name (./talk.ts `namedIn`) */
  named: Bundle[]
  /** the session itself, as a list would say it */
  self: HelperLine
  aside: Aside
}

let titled = async (g: Graph, b: Bundle) =>
  await sessionTitle(g, b) || String(comp(b, 'session')?.id ?? b.entity.eid)

// One session as a list says it, from the entries its status reads.
let lineOf = async (g: Graph, row: Bundle, title: string) => {
  let eid = row.entity.eid
  let [read, marks] = await Promise.all([
    statusEntries(g, eid, ['created', 'content', ...NOT_INPUT]),
    marksRead(g, eid),
  ])
  let entries = ordered(read)
  let ask = entries.findLast((b) => b.ask)
  let model = String(comp(ask, 'ask')?.served ?? comp(ask, 'ask')?.to ?? '')
  let ids = [...new Set([...namedIn(row, entries), ...model ? [model] : []])]
  let named = ids.length ? (await g.get(ids)).filter(Boolean) : []
  let names = namesFrom(named)
  let label = model &&
    labelOf(
      comp(named.find((b) => b.entity.eid == model), 'model'),
      undefined,
      model,
    )
  return {
    turn: turnOf(entries, names, marks),
    stands: standingIn(entries, marks),
    line: helperLine({
      session: eid,
      title,
      since: at(row),
      entries,
      marks,
      fork: !!comp(row, 'fork')?.request,
      place: (dispatchStatus(row) ?? null) as Place,
      href: href(eid),
      ...label ? { model: label } : {},
    }, names),
  }
}

// The helpers it lists: those at work, and those begun within the day a list
// keeps one that ended.
let helpersOf = async (g: Graph, session: Eid, now: number) => {
  if (!g.vocab.comp('spawned')) return []
  let since = new Date(now - KEPT).toISOString()
  let [working, recent] = await Promise.all([
    helping(g, session, HELPERS),
    g.read(
      line`.spawned.parent=${session}&.created.at>${since}&.order=-created.at&.limit=${HELPERS}&.fields=entity.eid`,
    ),
  ])
  let ids = [...new Set([...working, ...recent].map((b) => b.entity.eid))]
  if (!ids.length) return []
  let rows = await g.read(
    line`.entity.eid=${ids}&.session&.fields=${fields(g)}`,
  )
  let lines = await Promise.all(
    rows.map(async (b) => (await lineOf(g, b, await titled(g, b))).line),
  )
  return listed(lines, HELPERS, now)
}

/** The session `said` names, read for its page: its newest entries, or those
 * before the sequence `before`. Nothing where the reader sees no such
 * session. */
export let readPage = async (
  g: Graph,
  said: string,
  { before, now = Date.now() }: { before?: number; now?: number } = {},
): Promise<PageRead | undefined> => {
  let session = await sessionFor(g, said, fields(g))
  if (!session) return undefined
  let eid = session.entity.eid
  let above = comp(session, 'spawned')?.parent
  let past = before == null ? line`` : line`&.entry.seq<${before}`
  let title = await titled(g, session)
  let [newest, own, helpers, parent] = await Promise.all([
    g.read(
      line`.entry.session=${eid}${sub(past)}&.order=-entry.seq&.limit=${
        PAGE + 1
      }&*`,
    ),
    lineOf(g, session, title),
    helpersOf(g, eid, now),
    above ? sessionFor(g, String(above), fields(g)) : undefined,
  ])
  let rows = ordered(newest.slice(0, PAGE))
  let ids = namedIn(session, rows)
  return {
    session,
    title,
    ...parent
      ? {
        parent: {
          title: await titled(g, parent),
          href: href(parent.entity.eid),
        },
      }
      : {},
    rows,
    more: newest.length > PAGE,
    ...before == null ? {} : { before },
    named: ids.length ? (await g.get(ids)).filter(Boolean) : [],
    self: own.line,
    aside: { turn: own.turn, helpers },
  }
}

// The page's own layout; everything in it is the kit's.
let CSS = `
.SessionPage { --entry-gutter: 1rem; box-sizing: border-box; max-width: 72rem; margin: 0 auto; padding: 1rem; overflow-wrap: anywhere; }
.SessionPage_Body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap); margin-top: 1rem; }
@media (min-width: 60rem) {
  .SessionPage_Body:has(> aside) { grid-template-columns: minmax(0, 1fr) 20rem; align-items: start; }
}
@media (max-width: 59.99rem) { .SessionPage_Body > aside { order: -1; } }
`

let document = (title: string, body: string) =>
  '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<meta name="robots" content="noindex">' +
  `<title>${esc(title)}</title>` +
  `<link rel="stylesheet" href="${PAGE_PATH}.css"><style>${CSS}</style>` +
  `</head><body>${body}</body></html>`

/** The document of a session's page, its ages said as of `now`. */
export let drawPage = (read: PageRead, now: number = Date.now()): string => {
  let { session, title, parent, rows, more, before, named, self, aside } = read
  let eid = session.entity.eid
  let live = before == null && self.standing == 'running'
  let earlier = more
    ? h(
      Button,
      { mod: 'quiet', href: `${href(eid)}?before=${seqOf(rows[0])}` },
      'Earlier messages',
    )
    : rows.length
    ? undefined
    : h(
      Transcript.Status,
      null,
      before == null ? 'No entries yet.' : 'No earlier entries.',
    )
  return document(
    title,
    markup(h(
      Host.Provider,
      { value: opening('/{id}') },
      h(
        SessionPage,
        {
          title,
          standing: self.standing,
          since: self.since,
          until: self.until,
          model: self.model,
          aside,
          now,
          parent,
          newest: before != null
            ? href(eid)
            : rows.length
            ? '#newest'
            : undefined,
        },
        h(Talked, {
          e: session,
          rows,
          named,
          live,
          more,
          above: earlier,
          whole: true,
          io: {
            link: (id: string) => `/${encodeURIComponent(id)}`,
            name: (id: string) => id.slice(0, 8),
            // Every entry it was given is drawn: earlier ones are a page away.
            state: (id: string) => ({
              entity: { eid: id },
              Conversation: { take: PAGE },
            }),
            set: () => {},
          },
        }),
      ),
    )),
  )
}

/** The document that says there is no such session. */
export let missingPage = (): string =>
  document(
    'Session not found',
    markup(h(
      'main',
      { className: 'SessionPage' },
      h(Notice, null, 'Session not found. Check the address and try again.'),
    )),
  )

/** The stylesheet every session's page wears. */
export let pageSheet = async (): Promise<string> => {
  let { composition, stylesheet } = await import('@yaks/ui')
  return await stylesheet(composition)
}
