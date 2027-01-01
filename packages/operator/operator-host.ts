import {
  going,
  KEPT,
  type Place,
  type Standing,
  standingIn,
  turnOf,
} from '@yaks/session/now'
import {
  conversationPage,
  pageBytes,
  pageLimits,
} from '@yaks/session/conversation-page'
import type { OperatorRead } from './operator-history.ts'
import type { Inspected, Inspecting } from './operator-inspect.ts'
import { workingFrom, WORKS } from './operator-working.ts'
import {
  appWrites,
  deployTool,
  draftOf,
  goSteps,
  releasedOf,
} from './operator-go-step.ts'
import { CONVERSATION } from './talk-views.ts'
import {
  conversationDrawing,
  type ConversationPicture,
  drawConversation,
  foldSources,
} from './operator-conversation-picture.ts'
import { type Go } from './operator-go.ts'
import {
  chatMarks,
  chatRequest,
  personalMarks,
  recentAppCalls,
  recentAppInputs,
} from './operator-replies.ts'
import { Refused } from '@yaks/graph/errors'
import {
  ASKED as CAME,
  askedOf as cameOf,
  newestFirst,
  PROPOSAL_REVIEW,
} from './operator-arrival.ts'
import { attachedTo } from '@yaks/blob/attachment'
import { sessionsOn, taskSession } from '@yaks/session/intake'
import { waitingForCapacity } from './operator-capacity.ts'
import { WAITS } from '@yaks/session'
import { CONTENT_CHAT, contentThread } from './operator-panel.ts'
import { type Built, type Line, line as q, sub } from '@yaks/query'
import { openedIn, updateCounts, updatesOf } from './operator-updates.ts'
import { elapsed } from '@yaks/workerd/hops'
import {
  addressed,
  type Bundle,
  type Comp,
  type Graph,
  type ReadOpts,
  type TransientFrame,
} from '@yaks/graph'
import type { Frame, Opening, Sink } from '@yaks/api'
import type { Reached } from '@yaks/api/reached'
import { refusal } from '@yaks/api/refuse'
import {
  covers,
  stand,
  talkAsked,
  talkEid,
  talkRow,
  type TalkWatch,
  type Told,
} from './operator-talk.ts'
import type { Hearing, VoiceLine } from './operator-talk.ts'
import { draftEid } from '@yaks/draft'
import { derivedEid } from '@yaks/graph/identity'
import { sha256 } from '@yaks/graph/sha256'
import { held as wakesFor } from '@yaks/wake'
import { type Level, writes } from '@yaks/member'
import { eids, parts } from '@yaks/markdown/structural'
import { partAsks } from '@yaks/ux/part-line'
import { partKey } from './operator-part.ts'
import { whole as asLine } from '@yaks/query'
import { chatOwner, inChat, owns, placed, seenBy } from './operator-access.ts'
import { calledOn, scheduledText, SYSTEM_CHANNELS } from './operator-source.ts'
import type { Request } from './operator-receive.ts'
import { rootAt, rootOf, spaceOf, titleAt } from './operator-root.ts'
import { inputOf } from '@yaks/session/intake'
import { attemptState, seqOf } from '@yaks/session/status'
import { drawnFiles, keptOf } from './operator-files.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Sending } from './operator-send.ts'
import { channeled } from './channel-move.ts'
import { escalationsMoved } from './operator-escalation-move.ts'
import {
  appLabels,
  arrivingLines,
  chatPart,
  intakeRuns,
  type OperatorStore,
} from './operator-store.ts'
import { transcript } from '@yaks/session/transcript'
import { once } from '@yaks/vocab/wire'
import { toldOf } from '@yaks/session/told'
import { dispatchStatus } from '@yaks/session/admission'
import type { Tool } from '@yaks/model'
import { caught } from '@yaks/workerd/defects'
import {
  drawHelper,
  drawSteps,
  type HelperPicture,
  type Paint,
  paintHere,
  seePicture,
  type StepPicture,
  type ThreadPicture,
} from './operator-picture.ts'
import { type frame as stepFrame, type Worked } from './operator-view.ts'
import {
  type ActiveWork,
  activitySteps,
  betweenCalls,
} from './operator-tool-work.ts'
import { type Spending, spent } from '@yaks/spend/ledger'
import { TAKE } from '@yaks/ux/conversation'
import {
  type Asked,
  type Helper,
  type Lines,
  type OpenedFold,
  type Room,
  transcriptWords,
  WORDS,
} from './operator-draw.ts'
import {
  integrationNamed,
  type Named as ToolNamed,
  namer,
  type Naming,
  NOT_INPUT,
} from '@yaks/session/conversation-data'

import { type Fix, summary } from '@yaks/dashboard/dashboard'

type Store = OperatorStore
type Held = {
  person: string
  space: string
  role?: Level | null
  administrative?: boolean
  contentApp?: string
  called?: string
}
type Reader = { store: Store; named: Named }

/** Channel presentation supplied by the host only when reading its chat and call data. */
export type ChannelPictures = {
  rooms?: (store: Store, entries: Bundle[]) => Promise<{
    rooms: Record<string, Room>
    roomNames: Record<string, string>
  }>
  callTitle?: () => Promise<(via: string) => string | undefined>
}

type Receiving = Parameters<typeof import('./operator-receive.ts').receive>[3]
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Record<string, unknown> | undefined

/** What to call a person: directory `nameAt`. */
export type Named = (person: string) => Promise<string | null>

// Nobody known by name: a call says its step without one.
let nameless: Named = () => Promise.resolve(null)

// The person a transcript's sessions work for, by what they are called.
let personOf = async (store: Store, entries: Bundle[], named: Named) => {
  let sessions = await store.g.get(
    [...new Set(entries.map((b) => String(comp(b, 'entry')?.session ?? '')))]
      .filter(Boolean),
    WORKS,
  )
  let person = sessions.map((b) => workingFrom(b)?.person)
    .find(Boolean)
  return person ? await named(String(person)) : null
}

// What each call in a transcript is said from, to the person it works for:
// the tool it points at (`call.to` is a tool's eid), as its `tool` names it,
// and that person (operator-draw.ts `namer`).
let namingOf = async (
  store: Store,
  entries: Bundle[],
  named: Named,
): Promise<Naming> => {
  let calls = entries.flatMap((b) => b.call ? [comp(b, 'call')!] : [])
  let integrations = [
    ...new Set(
      calls.flatMap((c) =>
        integrationNamed(c.args as Record<string, unknown>) ?? []
      ),
    ),
  ]
  let [tools, person, ids, logos] = await Promise.all([
    store.g.get([...new Set(calls.map((c) => String(c.to)))], ['tool']),
    chatPart('person name', () => personOf(store, entries, named), null),
    idsOf(store, entries),
    integrations.length && store.logos
      ? chatPart('integration logos', () => store.logos!(integrations), {})
      : undefined,
  ])
  return {
    tools: Object.fromEntries(
      tools.filter(Boolean).map((b) => {
        let { name, title, step, readOnly } =
          (comp(b, 'tool') ?? {}) as ToolNamed
        return [b.entity.eid, { name, title, step, readOnly }]
      }),
    ),
    person,
    ids,
    ...logos ? { logos } : {},
  }
}

// What the entities the entries' words name are called, by eid: each the
// store calls by its id (operator-store.ts `known`), as the model reads it.
// An entry's words are Markdown the conversation draws (@yaks/session
// `markdown`), not prose the store swaps, so an eid a model wrote stays.
let idsOf = async (store: Store, entries: Bundle[]) => {
  let named = new Set(
    entries.flatMap((b) => eids(String(comp(b, 'content')?.body ?? ''))),
  )
  if (!named.size) return {}
  let known = await store.known(named)
  return Object.fromEntries(
    [...named].flatMap((eid) => {
      let id = known(eid)
      return id ? [[eid, id]] : []
    }),
  )
}

// Admin reads include compactions and producing requests outside the page.
let metadataOf = async (store: Store, entries: Bundle[]) => {
  let sessions = [
    ...new Set(entries.map((b) => String(comp(b, 'entry')?.session ?? ''))),
  ].filter(Boolean)
  let sources = [
    ...new Set(entries.flatMap((b) => {
      let source = (comp(b, 'output') ?? comp(b, 'call'))?.source
      return source ? [String(source)] : []
    })),
  ]
  let [checkpoints, asks] = await Promise.all([
    Promise.all(sessions.map((id) =>
      store.g.read(
        q`.checkpoint .entry.session=${id}&.fields=entry.session,entry.seq`,
      )
    )).then((rows) => rows.flat()),
    store.g.get(sources, ['ask', 'cost', 'usage', 'using']),
  ])
  let models = await store.g.get([
    ...new Set(asks.flatMap((b) => {
      let model = comp(b, 'using')?.model ?? comp(b, 'ask')?.to
      return model ? [String(model)] : []
    })),
  ], ['model'])
  return { checkpoints, asks, models }
}

// A conversation's lines and its helpers', whose steps it names too.
let helperEntries = (h: Helper): Bundle[] => [
  ...h.entries,
  ...h.children?.flatMap(helperEntries) ?? [],
]

let withHelpers = (entries: Bundle[], helpers: Helper[]) => [
  ...entries,
  ...helpers.flatMap(helperEntries),
]

let entriesOf = async (store: Store, sessions: Bundle[]) =>
  (await Promise.all(sessions.map((b) => transcript(store.g, b.entity.eid))))
    .flat()

// The helpers these sessions started, each with the call that started it and
// its own lines (a fork's, without the conversation it was forked from).
// `calls`, when given, keeps only the helpers started by the calls drawn.
let helpersOf = async (
  store: Store,
  sessions: Bundle[],
  calls?: Set<string>,
): Promise<Helper[]> => {
  return await helpedBy(store, await childrenOf(store, sessions, calls))
}

// Read the bounded transcript window as call/answer projections, not the
// helper's conversation, prompt, or tool output. A descendant's work belongs
// at the same launch point as the branch that started it.
let newestStanding = (store: Store, session: string) =>
  store.g.read(
    q`.entry.session=${session}&.order=-entry.seq&.limit=1&.fields=entry.session,entry.seq`,
  )

let workOfSession = async (store: Store, session: string) => {
  let fields = [
    'entry.seq',
    'entry.session',
    'created.at',
    'call',
    'interrupted',
    'returned',
  ]
  let calls = await store.g.read(
    q`.entry.session=${session}&.call&!archived&.order=-entry.seq&.limit=${SHOWN}&.fields=${fields}`,
  )
  if (!calls.length) return []
  let results = await store.g.read(
    q`.entry.session=${session}&.result.call=${
      calls.map((c) => c.entity.eid)
    }&.order=entry.seq&.fields=result.call,refusal.code,exception.type,failed,interrupted`,
  )
  return [...calls.reverse(), ...results]
}

let helpedBy = async (
  store: Store,
  started: Bundle[],
  path = new Set<string>(),
): Promise<Helper[]> => {
  let helpers = started.filter((b) =>
    !path.has(b.entity.eid) && comp(b, 'spawned')?.quiet == null
  )
  if (!helpers.length) return []
  let below = await childrenOf(store, helpers)
  return await Promise.all(helpers.map(async (b) => {
    let session = b.entity.eid
    let [entries, children, newest] = await Promise.all([
      workOfSession(store, session),
      helpedBy(
        store,
        below.filter((c) => comp(c, 'spawned')?.parent == session),
        new Set([...path, session]),
      ),
      newestStanding(store, session),
    ])
    let between = betweenCalls(
      session,
      ...await Promise.all([
        standsOf(store, session),
        marksOf(store, session),
      ]),
    )
    return {
      ...between ? { between } : {},
      session,
      call: comp(b, 'spawned')?.call as string | undefined,
      entries: [...entries, ...newest],
      children,
    }
  }))
}

// The sessions these sessions started, only those started by `calls` when
// given.
let childrenOf = async (
  store: Store,
  sessions: Bundle[],
  calls?: Set<string>,
) => {
  if (calls && !calls.size) return []
  return (await Promise.all(
    sessions.map((b) =>
      store.g.read(
        q`.spawned.parent=${b.entity.eid}${
          sub(calls ? q`&.spawned.call=${[...calls]}` : q``)
        }&.fields=spawned.parent,spawned.call,spawned.quiet`,
      )
    ),
  )).flat()
}

// The helpers a session's aside lists beside those its drawn lines started
// (`calls`): at work, or begun within the day the aside keeps one (`KEPT`),
// however many lines the conversation has moved on since.
let besideOf = async (store: Store, session: string, calls: Set<string>) => {
  let since = new Date(Date.now() - KEPT).toISOString()
  return (await store.g.read(
    q`.spawned.parent=${session}&!spawned.quiet&(.session.status=pending,running,queued|.created.at>${since})&.order=-created.at&.fields=spawned.call,created.at`,
  )).filter((b) => !calls.has(String(comp(b, 'spawned')?.call)))
}

// The calls among a session's newest lines, `most` of them.
let callsOf = async (store: Store, session: string, most: number) =>
  new Set(
    (await store.g.read(
      q`.entry.session=${session}&.order=-entry.seq&.limit=${most}&.fields=call.to`,
    )).flatMap((b) => b.call ? [b.entity.eid] : []),
  )

// A session's own newest lines, oldest first, `most` of them and every one
// past `from`: never the conversation a fork was forked from, and never the
// whole of one that has run for weeks.
let linesOf = async (
  store: Store,
  session: string,
  most: number,
  from?: number,
) => {
  let newest =
    (await filled(store, await store.g.read(newestOf(session, most))))
      .reverse()
  let oldest = Number(comp(newest[0], 'entry')?.seq)
  if (from == null || newest.length < most || !(oldest > from + 1)) {
    return newest
  }
  return [
    ...await drawnOf(
      store,
      q`.entry.session=${session}&.entry.seq>${from}&.entry.seq<${oldest}&.order=entry.seq`,
    ),
    ...newest,
  ]
}

// The lines `where` names as a conversation draws them: every component but
// two whose bulk it never draws, of which it reads only what it does. Of a
// call's `result`, the call it answers, never its value (a page's screenshot,
// a file); of a line's `sending`, the shas of its tool offer and its
// instructions (`told`), read once each by `askedOf`. An ask kept before its
// store's told pass (operator-told-move.ts) holds its instructions' text: those are
// read a few asks at a time, each text held once. The rest are read by
// identity, which reads only the tables each entry's archetype holds: an
// optional field for every word of the vocabulary was a statement each,
// about 110 a read and 2,300 a page (T-2087).
let drawnOf = async (store: Store, where: Built) =>
  await filled(store, await store.g.read(q`${sub(where)}&.fields=${SLIM}`))

// A session's newest lines, `most` of them, as `filled` starts from: of
// those before the sequence `before`, when given.
let newestOf = (
  session: string,
  most: number,
  fields = SLIM,
  before?: number,
) =>
  q`.entry.session=${session}${
    sub(before == null ? q`` : q`&.entry.seq<${before}`)
  }&.order=-entry.seq&.limit=${most}&.fields=${fields}`

// Lines read slim (`SLIM`), each filled with what is drawn of it: every
// session's in one read by identity, which reads each table once.
let filled = async (store: Store, slim: Bundle[]): Promise<Bundle[]> => {
  let at = new Map(
    (await store.g.get(slim.map((b) => b.entity.eid), drawnComps(store.g)))
      .filter((b) => !b.tombstone).map((b) => [b.entity.eid, b]),
  )
  let rows = slim.flatMap((s): Bundle[] => {
    let b = at.get(s.entity.eid)
    return b
      ? [{
        ...b,
        ...s.result ? { result: s.result } : {},
        ...s.sending ? { sending: s.sending } : {},
      }]
      : []
  })
  await instructed(
    store,
    rows.filter((b) => b.ask && !comp(b, 'sending')?.told),
  )
  return rows
}
let SLIM = ['entity.eid', 'result.call', 'sending.offer', 'sending.told']
let BULKY = ['result', 'sending']
let drawn = new WeakMap<Graph, string[]>()
let drawnComps = (g: Graph) => {
  let held = drawn.get(g)
  if (!held) {
    held = g.vocab.all.filter((n) => !BULKY.includes(n))
    drawn.set(g, held)
  }
  return held
}
// How many asks' instructions one read holds.
let FEW = 8
let instructed = async (store: Store, asks: Bundle[]) => {
  let held = new Map<string, string>()
  for (let i = 0; i < asks.length; i += FEW) {
    let some = asks.slice(i, i + FEW)
    let read = await store.g.read(
      q`.entity.eid=${
        some.map((b) => b.entity.eid)
      }&.fields=entity.eid,sending.instructions`,
    )
    let said = new Map(read.map((b) => [b.entity.eid, comp(b, 'sending')]))
    for (let b of some) {
      let text = said.get(b.entity.eid)?.instructions
      if (typeof text != 'string') continue
      if (!held.has(text)) held.set(text, text)
      b.sending = { ...comp(b, 'sending'), instructions: held.get(text) }
    }
  }
}
// The helpers these calls started, each with its own lines.
let helpersBy = async (store: Store, calls: Set<string>): Promise<Helper[]> =>
  calls.size
    ? await helpedBy(store, await store.g.read(q`.spawned.call=${[...calls]}`))
    : []
// Where a helper runs and its model, from its own rows: the machine its run
// went to (`operator_machine`) and the model asked of it there; else the
// model that answered its newest ask, or the one its input names, by its
// label. Only a run off yaks.app names where it runs: its person's machine
// where that model's provider is the machine (@yaks/model/machine `MACHINE`),
// which answers each step. The renderer decides what to name.
let ranOn = async (store: Store, row: Bundle, entries: Bundle[]) => {
  let machine = comp(row, 'operator_machine')
  if (machine) return { machine }
  let ask = comp(entries.findLast((b) => b.ask), 'ask')
  let using = comp(entries.findLast((b) => comp(b, 'using')?.model), 'using')
  let eid = String(ask?.served ?? ask?.to ?? using?.model ?? '')
  let from = String(using?.provider ?? '')
  let rows = await store.g.get([eid, from].filter(Boolean), [
    'model',
    'provider',
  ])
  let at = (e: string) => rows.find((b) => b?.entity.eid == e)
  return {
    provider: comp(at(from), 'provider')?.name,
    ...eid ? { model: { eid, row: comp(at(eid), 'model') } } : {},
  }
}

let helperPicture = async (
  store: Store,
  helper: Helper,
  opens?: string,
): Promise<HelperPicture | null> => {
  let { session, entries } = helper
  if (!session) return null
  let [row] = await store.g.get([session])
  if (!row) return null
  return {
    session,
    title: await titleAt(store, row),
    since: String(comp(row, 'created')?.at ?? ''),
    entries,
    fork: !!comp(row, 'fork')?.request,
    place: (dispatchStatus(row) ?? null) as Place,
    ...await ranOn(store, row, entries),
    ...opens ? { href: `${opens}/${session}` } : {},
  }
}

let workingPictures = (helpers: Helper[], opens?: string): Helper[] =>
  helpers.map((h) => ({
    ...h,
    ...h.session && opens ? { href: `${opens}/${h.session}` } : {},
    ...h.children ? { children: workingPictures(h.children, opens) } : {},
  }))

let pictured = (store: Store, helpers: Helper[], opens?: string) =>
  Promise.all(helpers.map(async (h) => {
    let entries = h.session ? await linesOf(store, h.session, TAIL) : []
    let picture = await helperPicture(store, { ...h, entries }, opens)
    return picture ? { ...h, picture } : h
  }))

/** What a helper's own page says of it: the session that started it, where
 * it opens and, when that is a helper too, what it was asked (else it is the
 * person's conversation). How the helper stands is its aside's (`Aside`
 * `self`). */
export type HelperPage = {
  parent: { eid: string; href: string; asked?: string }
}

// A helper's page's word on it (`HelperPage`).
let helperPage = async (
  store: Store,
  row: Bundle,
  opens: string,
): Promise<HelperPage> => {
  let parent = String(comp(row, 'spawned')?.parent ?? '')
  let [above] = await store.g.get([parent], ['spawned', 'doc'])
  return {
    parent: {
      eid: parent,
      href: `${opens}/${parent}`,
      ...above?.spawned ? { asked: await titleAt(store, above) } : {},
    },
  }
}

// The newest lines a conversation draws: a long one is read from its end.
let SHOWN = 300
// The newest lines that say what a session is doing, and what a step changed.
let TAIL = 60

// An entry window starts at a prose boundary, not partway through an
// activity fold. Seek using only possible prose, not tool results or asks.
let boundaries = `(${WORDS}|.delivery&.output&.content|.content&${
  NOT_INPUT.map((name) => `!${name}`).join('&')
})` as Built
// The sequence before the newest prose line in (`floor`, `at`]. A run of steps
// with no prose of its own (a helper's calls) has no line to stop at, so the
// read itself must stop at `floor`: a read whose range held no prose walked the
// whole session down to 0 (bug 37504d3f).
let beforeSteps = async (
  store: Store,
  session: string,
  at: number,
  floor: number,
) => {
  while (at > floor) {
    let rows = await store.g.read(
      q`.entry.session=${session}&.entry.seq<=${at}&.entry.seq>${floor}&${
        sub(boundaries)
      }&.order=-entry.seq&.limit=16&.fields=entry.seq,content.body,output,delivery`,
    )
    let words = rows.find(transcriptWords)
    if (words) return Number(comp(words, 'entry')?.seq) - 1
    if (rows.length < 16) break
    at = Number(comp(rows.at(-1), 'entry')?.seq) - 1
  }
  return floor
}

// The newest `most` entries, extended to include the whole first fold.
// `from` is the sequence the page already started after; `before` excludes
// the next window's first entry when the page goes back for earlier lines.
let historyOf = async (
  store: Store,
  session: string,
  most: number,
  from?: number,
  before?: number,
) => {
  let slim = await store.g.read(
    newestOf(session, most + 1, [...SLIM, 'entry.seq'], before),
  )
  let at = Number(comp(slim.slice(0, most).at(-1), 'entry')?.seq)
  let earlier = slim.length > most
  // The newest SHOWN lines at most before the window: a run without prose
  // has nothing to stop at, and must not be read back to the session's start.
  let floor = Math.max(0, at - 1 - SHOWN)
  let start = earlier ? await beforeSteps(store, session, at, floor) : at - 1
  if (from != null && before == null) start = Math.min(start, from)
  // A page's `from` can be far behind (told is not moved when no one watches):
  // what it draws is the newest SHOWN lines at most, never the whole gap.
  start = Math.max(start, floor)
  let entries = [
    ...start < at - 1
      ? await drawnOf(
        store,
        q`.entry.session=${session}&.entry.seq>${start}&.entry.seq<${at}&.order=entry.seq`,
      )
      : [],
    ...(await filled(store, slim.slice(0, most))).reverse(),
  ]
  let first = Number(comp(entries[0], 'entry')?.seq)
  return {
    entries,
    ...entries.length ? { from: first - 1 } : {},
    more: earlier && (start == at - 1 || !!(await store.g.read(
      q`.entry.session=${session}&.entry.seq<${first}&.order=-entry.seq&.limit=1&.fields=entity.eid`,
    )).length),
  }
}

// Keep the app's latest exchanges within reach even if other conversations
// have moved them outside the root's recent turns.
let withAppHistory = async (
  store: Store,
  session: string,
  app: string,
  entries: Bundle[],
  count: number,
) => {
  let [inputs, spoken] = await Promise.all([
    recentAppInputs(store.g, session, app, count),
    recentAppCalls(store.g, session, app, count * 2),
  ])
  let named = [...inputs, ...spoken]
  if (!named.length) return entries
  let older = await Promise.all([
    drawnOf(store, q`.entry.session=${session}&.entity.eid=${named}`),
    inputs.length
      ? drawnOf(
        store,
        q`.entry.session=${session}&.operator_reply.to=${inputs}&.order=-entry.seq&.limit=${
          count * 4
        }`,
      )
      : [],
  ])
  return [
    ...new Map([...older.flat(), ...entries].map((b) => [b.entity.eid, b]))
      .values(),
  ]
    .sort((a, b) =>
      Number(comp(a, 'entry')?.seq) - Number(comp(b, 'entry')?.seq)
    )
}

// The tool offers and instructions these transcripts' asks name, by their
// sha, each read once.
let askedOf = async (
  store: Store,
  entries: Bundle[],
): Promise<Asked> => {
  let named = (name: string) =>
    new Set(entries.flatMap((b) => {
      let sha = comp(b, 'sending')?.[name]
      return b.ask && typeof sha == 'string' ? [sha] : []
    }))
  let [rows, instructions] = await Promise.all([
    store.g.get([...named('offer')], ['offer']),
    toldOf(store.g, named('told')),
  ])
  return {
    offers: new Map(
      rows.filter((b) => b?.offer).map((b) => [
        b.entity.eid,
        comp(b, 'offer')!.tools as Tool[],
      ]),
    ),
    instructions,
  }
}

// Each call that began among `entries`, which its conversation draws where
// it began (@yaks/operator/operator-docs `callsOf`). The chat platforms
// that name a call's line load only for lines holding one.
let drawnCalls = async (
  store: Store,
  entries: Bundle[],
  channels: ChannelPictures,
) => {
  if (!entries.some((b) => calledOn(b)?.began)) return {}
  let [{ callsOf }, title, { BROWSER_VOICE }] = await Promise.all([
    import('./operator-docs.ts'),
    channels.callTitle?.(),
    import('./operator-voice.ts'),
  ])
  // A browser's call is named as the Voice button that placed it.
  return callsOf(
    store.g,
    entries,
    (via) => via == BROWSER_VOICE ? 'Voice' : title?.(via) ?? 'Phone',
  )
}

// What a conversation draws beside its sessions' transcripts.
let seenOf = async (
  store: Store,
  sessions: Bundle[],
  entries: Bundle[],
  channels: ChannelPictures,
  calls?: Set<string>,
) => {
  let helpers = await helpersOf(store, sessions, calls)
  return {
    helpers,
    files: await drawnFiles(store, entries),
    calls: await drawnCalls(store, entries, channels),
    // A fault stopped it, and the fault's fix takes it up again
    // (operator-rerun.ts).
    ...sessions.some((b) => b.stalled) ? { stalled: true } : {},
  }
}

// Only a closing notice exposes a connector chat in its parent's transcript.
// Read its own entries, never the inherited main-thread prefix, each chat's
// at once. A fold leaves out what the chat's model was told (its asks and
// notes): it is the Operator's own context, drawn above in the conversation
// and on the chat's own page, and drawn again in each fold it made the
// `checks` page 4 MB, 3.4 MB of it in 12 folds, and its read 0.9-1.7 s of CPU.
//
// A page draws a chat's fold only as it opens (operator-draw.ts `threaded`),
// so only the chats `full` names are read whole; the rest are who chatted
// (`person` is whom for), read for every chat at once. With 181 chats in the
// `checks` conversation, reading each whole took 1.1 s of a 1.4 s read.
let threadsOf = async (
  store: Store,
  entries: Bundle[],
  named: Named,
  channels: ChannelPictures,
  called?: string,
  opens?: string,
  full: (notice: string) => boolean = () => true,
  person?: string,
): Promise<Record<string, ThreadPicture>> => {
  let notices = entries.filter((b) => b.notice && b.delivery)
  if (!notices.length) return {}
  let child = (n: Bundle) => String(comp(n, 'delivery')?.child ?? '')
  let rows = new Map(
    (await store.g.get(notices.map(child), ['spawned']))
      .filter(Boolean).map((b) => [b.entity.eid, b]),
  )
  let chats = notices.filter((n) => {
    let spawned = comp(rows.get(child(n)), 'spawned')
    return spawned?.quiet != null &&
      spawned.parent == comp(n, 'entry')?.session
  })
  let shallow = chats.filter((n) => !full(n.entity.eid)).map(child)
  let speakers = new Map(
    await Promise.all([...new Set(shallow)].map(async (session) => {
      let [first] = await store.g.read(
        q`.entry.session=${session}&.entry.from!=""&!ask&!prompt&.order=entry.seq&.limit=1&.fields=entry.from`,
      )
      return [
        session,
        comp(first, 'entry')?.from as string | undefined,
      ] as const
    })),
  )
  let read = await Promise.all(chats.map(async (notice) => {
    let session = child(notice)
    if (!full(notice.entity.eid)) {
      return [[notice.entity.eid, {
        session,
        who: speakers.get(session),
        person,
        opens,
      }]]
    }
    let row = rows.get(session)!
    let own = (await linesOf(store, session, SHOWN))
      .filter((b) => !b.ask && !b.prompt)
    let helped = await seenOf(store, [row], own, channels)
    let naming = await namingOf(store, withHelpers(own, helped.helpers), named)
    let seen = seePicture({
      ...helped,
      ...naming,
      called,
      opens,
      helpers: workingPictures(helped.helpers, opens),
    })
    let from = own.find((b) => comp(b, 'entry')?.from)
    return [
      [notice.entity.eid, {
        session,
        who: comp(from, 'entry')?.from as string | undefined,
        person: naming.person ?? undefined,
        transcript: { entries: own, seen },
      }],
    ] as [string, ThreadPicture][]
  }))
  return Object.fromEntries(read.flat())
}

// The task holding a session, by the link a task keeps to it.
let holding = async (store: Store, session: string) => {
  let [link] = await store.g.read(q`.contains .edge.to=${session}`)
  return String(comp(link, 'edge')?.from ?? '')
}

let RECENT = q`&?doc&?failed&?created&.order=-created.at&.limit=100`
let ARRIVED = q`&?operator_item&?operator_screen`
let REQUESTS = [
  q`.operator_request${sub(RECENT)}`,
  q`.operator_arrival${sub(ARRIVED)}${sub(RECENT)}`,
]

/** Requests with the newest answer each was given, and whether that answer
 * reached them, as one row each: an answer is its own row
 * (`operator_answer{request}`), or, from before, kept on its request. One
 * carried by another (`with`) reached them as that one did, and one carried
 * by a letter (`mail.target`, operator-writers.ts `LETTERED`) as its letter
 * did. */
export let answering = async (
  store: Store,
  requests: Bundle[],
): Promise<Bundle[]> => {
  if (!requests.length) return requests
  let read = await store.g.read(
    q`.operator_answer.request=${
      requests.map((r) => r.entity.eid)
    } ?delivered ?bounced ?refusal .order=created.at`,
  )
  let withs = [
    ...new Set(read.flatMap((a) => {
      let w = comp(a, 'operator_answer')!.with
      return w ? [String(w)] : []
    })),
  ]
  let [held, letters] = await Promise.all([
    store.g.get(withs),
    read.length
      ? store.g.read(
        q`.mail.target=${[
          ...new Set([...read.map((a) => a.entity.eid), ...withs]),
        ]} ?delivered ?bounced`,
      )
      : [],
  ])
  let rows = new Map(
    [...read, ...held.filter(Boolean)].map((b) => [b.entity.eid, b]),
  )
  let lettered = new Map(
    letters.map((l) => [String(comp(l, 'mail')!.target), l]),
  )
  // What carried an answer to them: its letter, else the answer itself.
  let carrier = (eid: string) => lettered.get(eid) ?? rows.get(eid)
  let answers = read.map((a) => {
    let w = comp(a, 'operator_answer')!.with
    let c = carrier(w ? String(w) : a.entity.eid)
    return c && c != a
      ? {
        ...a,
        ...c.delivered ? { delivered: c.delivered } : {},
        ...c.bounced ? { bounced: c.bounced } : {},
      }
      : a
  })
  let newest = new Map(
    answers.map((a) => [String(comp(a, 'operator_answer')!.request), a]),
  )
  let kept = await store.g.get(
    requests.filter((r) => !newest.has(r.entity.eid)).map((r) => r.entity.eid),
  )
  let own = new Map(kept.filter(Boolean).map((b) => [b.entity.eid, b]))
  return requests.map((r) => {
    let a = newest.get(r.entity.eid) ?? own.get(r.entity.eid)
    return a?.operator_answer
      ? {
        ...r,
        operator_answer: a.operator_answer,
        ...a.refusal ? { refusal: a.refusal } : {},
        ...a.delivered ? { delivered: a.delivered } : {},
        ...a.bounced ? { bounced: a.bounced } : {},
      }
      : r
  })
}
let requested = async (store: Store, queries: Line[] = REQUESTS) =>
  answering(
    store,
    newestFirst(...await Promise.all(queries.map((q) => store.g.read(q))))
      .slice(0, 100),
  )

// How long a request stands as what the Operator is on now, unanswered:
// longer, and it is one that will not be answered.
let WORKING = 60 * 60_000

/** The person's pending requests for the Dashboard. Automatic repairs are
 * the Operator's own work, even when run under this person's standing. */
export let fixesIn = async (
  store: Store,
  person: string,
  now: number = Date.now(),
): Promise<Fix[]> => {
  let since = new Date(now - WORKING).toISOString()
  let rows = await requested(
    store,
    [
      q`.operator_request.person=${person}&.operator_request.channel!=error&!failed&.created.at>${since}${
        sub(RECENT)
      }`,
      q`.operator_item.person=${person}&.operator_arrival.channel!=error&!failed&.created.at>${since}${
        sub(ARRIVED)
      }${sub(RECENT)}`,
    ],
  )
  return rows.flatMap((row): Fix[] =>
    row.operator_answer ? [] : [{
      request: row.entity.eid,
      at: String(comp(row, 'created')!.at),
      working: true,
      asked: scheduledText(cameOf(row)?.channel) ??
        summary(String(comp(row, 'doc')?.body ?? '')),
    }]
  )
}

// What the chat app opens a session by: the task holding it, or the session
// itself when it is a person's conversation or a helper of one.
let keyOf = async (store: Store, session: string) =>
  await holding(store, session) || session

// The conversation a request was taken up by: the task its answer names, or
// the task or conversation holding the session it went to.
let taskOf = async (store: Store, request: Bundle) => {
  let named = comp(request, 'operator_answer')?.task
  if (named) return String(named)
  let session = cameOf(request)?.session
  return session ? await keyOf(store, String(session)) : ''
}

// A request no task has taken yet, named by its first line.
let firstLine = (request: Bundle) =>
  String(comp(request, 'doc')?.body ?? '').split('\n')[0].slice(0, 80) ||
  'A request'

let taken = (requests: Bundle[]) =>
  requests.filter((r) =>
    !cameOf(r)?.session && !comp(r, 'operator_answer')?.task
  )

// A conversation, a task or a request as its work is listed, standing as
// `standing` says: while it works, since its turn under way began (of its
// newest lines), and once it ended, when it last changed (`at`).
let workAt = (
  open: string,
  title: string,
  entries: Bundle[],
  at: string,
  standing?: Standing,
): Worked => ({
  open,
  title,
  ...standing ? { standing } : {},
  step: '',
  since: turnOf(entries, namer({}))?.since ?? at,
  ...going({ standing }) ? {} : { until: at },
  at,
})

// The conversations these list: `person`'s own, or, for the platform's admin
// (`everyone`), every person's with this space's Operator, each called by
// whose it is.
let conversationsOf = async (
  store: Store,
  space: string,
  person: string,
  everyone?: Named,
) => {
  if (!everyone) {
    let root = await rootAt(store, space, person)
    let [held] = await store.g.get([root])
    return held?.session && await owns(store, root, { person, space })
      ? [{ root, title: CONVERSATION }]
      : []
  }
  let held = (await store.g.read(
    '(.works_for|.operator_session) ?works_for ?operator_session ?main_conversation ?spawned',
  )).filter((b) => {
    let o = workingFrom(b)
    return !b.spawned &&
      (o?.conversation || b.entity.eid == rootOf(space, String(o?.person)))
  })
  return await Promise.all(held.map(async (b) => ({
    root: b.entity.eid,
    title: await whose(b, everyone),
  })))
}

// What the admin calls a person's conversation: whose it is.
let sessionName = (session: Bundle, named: Named) =>
  named(workingFrom(session)?.person ?? '')

let whose = async (session: Bundle, named: Named) =>
  `Conversation with ${await sessionName(session, named) ?? 'someone'}`

// A helper the Operator started, as its work is listed (@yaks/session/now
// `helperLine`), its step named while it works, and its newest lines.
let helperOf = async (store: Store, helper: Bundle, named: Named) => {
  let lines = await linesOf(store, helper.entity.eid, TAIL)
  let names = namer(
    going({ standing: standingIn(lines) })
      ? await namingOf(store, lines, named)
      : {},
  )
  let { session, ...line } = drawHelper(
    {
      session: helper.entity.eid,
      title: await titleAt(store, helper),
      since: String(comp(helper, 'created')?.at ?? ''),
      entries: lines,
      ...await ranOn(store, helper, lines),
    },
    names,
    (error) => caught(error, { session: helper.entity.eid }),
  )
  let at = String(comp(lines.at(-1), 'created')?.at ?? line.since)
  let worked: Worked & { standing: Standing } = { ...line, open: session, at }
  return { worked, lines }
}

/** A piece of work as `helpingOf` tells it: a helper, and while it works,
 * the newest words it wrote. */
export type Helping = Worked & { standing: Standing; wrote?: string }

/**
 * The work a person's conversation set going, newest first, at most `most`:
 * each helper as `workOf` lists it, its step under way, and while it works,
 * the newest words it wrote, how far it got. A call's voice is told it
 * (operator-glance.ts).
 */
export let helpingOf = async (
  store: Store,
  space: string,
  person: string,
  most = 8,
  named: Named = nameless,
): Promise<Helping[]> => {
  let helpers = await store.g.read(
    q`.spawned.parent=${await rootAt(
      store,
      space,
      person,
    )} ?created ?doc .order=-created.at .limit=${most}`,
  )
  return await Promise.all(helpers.map(async (helper) => {
    let { worked, lines } = await helperOf(store, helper, named)
    if (!going(worked)) return worked
    let wrote = lines.findLast((b) =>
      b.output && !b.notice && !b.reasoning && b.content
    )
    return {
      ...worked,
      ...wrote ? { wrote: String(comp(wrote, 'content')!.body) } : {},
    }
  }))
}

/**
 * The Operator's work for `person`, as its conversations are listed
 * (operator-view.ts `worked`, `talks`): their conversation first, then,
 * newest first, the pieces of work it started, the requests no session has
 * taken yet, the tasks it worked on before a person had one conversation,
 * and, only for admins, its app repairs. Given `everyone`, what to call a person,
 * it lists every person's conversation and the work each started, as the
 * platform's admin inspects them.
 */
export let workOf = async (
  store: Store,
  space: string,
  person: string,
  everyone?: Named,
): Promise<Worked[]> => {
  let conversations = await conversationsOf(store, space, person, everyone)
  let [tasks, requests, helpers] = await Promise.all([
    store.g.read('.task ?doc ?created ?updated .order=-created.at .limit=50'),
    requested(store),
    conversations.length
      ? store.g.read(
        q`.spawned.parent=${
          conversations.map((c) => c.root)
        } ?created ?doc .order=-created.at .limit=50`,
      )
      : [],
  ])
  let own = async (rows: Bundle[]) => {
    if (everyone) return rows
    let allowed = await Promise.all(
      rows.map((b) => inChat(store, b.entity.eid, { person, space })),
    )
    return rows.filter((_, i) => allowed[i])
  }
  // Each task's newest lines, as a conversation's below: fifty tasks' whole
  // transcripts at once held more than the Builder's isolate could.
  let drawn = await Promise.all((await own(tasks)).map(async (task) => {
    let session = (await sessionsOn(store.g, task.entity.eid)).at(-1)
    let entries = session ? await linesOf(store, session.entity.eid, TAIL) : []
    return workAt(
      task.entity.eid,
      String(comp(task, 'doc')?.title ?? 'A request'),
      entries,
      String(comp(task, 'updated')?.at ?? comp(task, 'created')?.at ?? ''),
      standingIn(entries),
    )
  }))
  let titles = new Map(conversations.map((c) => [c.root, c.title]))
  let work = await Promise.all(
    helpers.filter((b) => !comp(b, 'spawned')?.notice).map(async (helper) => ({
      ...(await helperOf(store, helper, everyone ?? nameless)).worked,
      from: titles.get(String(comp(helper, 'spawned')?.parent)),
    })),
  )
  let waiting = taken(await own(requests)).map((r) =>
    workAt(
      r.entity.eid,
      firstLine(r),
      [],
      String(comp(r, 'created')?.at ?? ''),
      r.failed ?? r.bounced ? 'failed' : 'waiting',
    )
  )
  // A conversation no one has spoken in yet stands no way.
  let talking = await Promise.all(conversations.map(async ({ root, title }) => {
    let entries = await linesOf(store, root, TAIL)
    return workAt(
      root,
      title,
      entries,
      String(comp(entries.at(-1), 'created')?.at ?? ''),
      entries.every((b) => b.notice || b.prompt)
        ? undefined
        : standingIn(entries),
    )
  }))
  return [
    ...talking,
    ...[...waiting, ...work, ...drawn].sort((a, b) => b.at.localeCompare(a.at)),
  ]
}

// How far back the Spending page reads, the days a request's split is kept
// (@yaks/session `context_parts`), and the most helpers it names.
let SPENT_DAYS = 30
let NAMED = 200

// What an ask's row carries for spending: who it went to and what it cost.
let ASKED =
  q`ask.to,entry.session,using.provider,attempt.state,usage.input_tokens,usage.cached_tokens,usage.output_tokens,cost.dollars,context_parts.parts,created.at,updated.at`

/**
 * What this space's Operator spent over the last thirty days, for the
 * platform's admin (`everyone`): every conversation and task with its helpers
 * rolled up into it, each day's dollars by provider, and what each piece of
 * its requests cost (@yaks/spend/ledger `spent`). It reads only the
 * properties it counts, never what a request was sent.
 */
let spendingOf = async (
  store: Store,
  space: string,
  person: string,
  everyone: Named,
  now = Date.now(),
  audit: { details?: boolean; open?: string } = {},
): Promise<Spending> => {
  let since = new Date(now - SPENT_DAYS * 86_400_000).toISOString()
  let [asks, sessions, tasks, edges, prices, providers, conversations] =
    await Promise.all([
      store.g.read(
        q`.ask .created.at>=${since} .fields=${sub(ASKED)}`,
      ),
      store.g.read(
        '.session .fields=doc.title,spawned.parent,spawned.call,fixed.parts,session.status,session.source,created.at,updated.at',
      ),
      store.g.read('.task .fields=doc.title'),
      store.g.read('.contains .fields=edge.from,edge.to'),
      store.g.read(
        '.price .fields=price.input,price.output,price.cached,price.cache_write',
      ),
      store.g.read('.provider .fields=provider.name'),
      conversationsOf(store, space, person, everyone),
    ])
  let titled = new Map(
    tasks.map((t) => [t.entity.eid, String(comp(t, 'doc')?.title ?? '')]),
  )
  let carried = new Map<string, string>()
  let sourceCalls = await store.g.get(
    sessions.flatMap((s) =>
      comp(s, 'session')?.source ? [String(comp(s, 'session')!.source)] : []
    ),
    ['call'],
  )
  let sourceEntries = await store.g.get(
    sourceCalls.flatMap((s) =>
      comp(s, 'call')?.source ? [String(comp(s, 'call')!.source)] : []
    ),
    ['entry'],
  )
  for (let e of edges) {
    let { from, to } = comp(e, 'edge') ?? {}
    if (titled.has(String(from))) carried.set(String(to), String(from))
  }
  let spawned = new Set(
    sessions.filter((s) => s.spawned).map((s) => s.entity.eid),
  )
  let helpers = [
    ...new Set(
      asks.map((a) => String(comp(a, 'entry')?.session ?? ''))
        .filter((s) => spawned.has(s) && !carried.has(s)),
    ),
  ]
  let calls = await store.g.get(
    sessions.flatMap((s) =>
      comp(s, 'spawned')?.call ? [String(comp(s, 'spawned')!.call)] : []
    ),
    ['call'],
  )
  let briefs = new Map(calls.map((c) => [
    c.entity.eid,
    String((comp(c, 'call')?.args as Comp | undefined)?.prompt ?? '').split(
      '\n',
    )[0].slice(0, 80),
  ]))
  let called = new Map(sessions.flatMap((s) => {
    if (!s.spawned) return []
    // Named by its task; one started before that, by the words it was sent.
    let brief = String(comp(s, 'doc')?.title ?? '') ||
      briefs.get(String(comp(s, 'spawned')?.call))
    return brief ? [[s.entity.eid, brief] as const] : []
  }))
  let titles = new Map([
    ...conversations.map(({ root, title }) => [root, title] as const),
    ...titled,
    ...await Promise.all(
      helpers.filter((h) => !called.has(h)).slice(0, NAMED)
        .map(async (h) =>
          [
            h,
            await titleAt(
              store,
              (await store.g.get([h], ['session', 'spawned', 'doc']))[0],
            ),
          ] as const
        ),
    ),
    ...called,
  ])
  return spent({
    ...audit,
    since,
    sources: [...sourceCalls, ...sourceEntries],
    asks,
    sessions,
    tasks: carried,
    titles,
    prices: new Map(
      prices.map((p) => [p.entity.eid, comp(p, 'price') ?? {}]),
    ),
    providers: new Map(
      providers.map((p) => [p.entity.eid, String(comp(p, 'provider')?.name)]),
    ),
  })
}

/**
 * What an id opens, found one way for the chat app, the admin page and
 * operator_read: a conversation's session (a request's, when a session took
 * it up), the task a request or task is worked under, or the request alone
 * (`answering`) while no session has taken it. A line opens the conversation
 * it is in, so an id read off any line of one finds it.
 */
export let openedOf = async (
  store: Store,
  opened: string,
  brief = false,
): Promise<{ session?: Bundle; task?: Bundle; waiting?: Bundle[] }> => {
  let read = async (id: string) => {
    if (brief) {
      let [session] = await store.g.read(
        q`.entity.eid=${id}&.session&.fields=session.source,spawned.parent,spawned.call,spawned.quiet,works_for.person,conversation_scope.record_app,conversation_scope.content_app,operator_session.person,operator_session.record_app,operator_session.content_app,doc.title,created.at,stalled.fault`,
      )
      if (session) return { ...session, session: session.session ?? {} }
    }
    return (await store.g.get([id]))[0]
  }
  let named = await read(opened)
  let line = comp(named, 'entry')?.session
  let row = line ? await read(String(line)) : named
  let open = row?.entity.eid ?? opened
  if (row?.session) return { session: row }
  let waiting = cameOf(row) ? await answering(store, [row!]) : []
  let task = row?.task
    ? open
    : waiting.length
    ? await taskOf(store, waiting[0])
    : ''
  let held = task && task != open ? await read(task) : row
  if (held?.session) return { session: held }
  if (held?.task) return { task: held }
  if (!waiting.length) return {}
  if (!waiting[0].failed && !waiting[0].operator_answer) {
    let status = (await intakeRuns(store.g, [open])).get(open)
    if (status) waiting[0] = { ...waiting[0], progress: status }
  }
  let sent = (await attachedTo(store.g, [open])).get(open)
  if (sent) {
    let files = sent.map((f) => ({ ...f, mime: f.media_type }))
    waiting[0] = { ...waiting[0], sent: { files } }
  }
  return { waiting }
}

// The calls among these lines.
let callsIn = (entries: Bundle[]) =>
  new Set(entries.flatMap((b) => b.call ? [b.entity.eid] : []))

// A conversation that is not here, or not yet.
const EMPTY_CONVERSATION = {
  task: '',
  begun: '',
  title: '',
  waiting: [] as Bundle[],
  standing: '',
}

// Where a conversation stands: each session it draws, its own and the
// helpers they started, by their newest lines and archive membership, so a
// reconnect reads again only when a line landed or an archive mark changed.
let standing = (sessions: string[], entries: Bundle[], archived: Bundle[]) =>
  [...new Set(sessions)].sort().map((eid) => {
    let seqs = entries.filter((b) => comp(b, 'entry')?.session == eid)
      .map((b) => Number(comp(b, 'entry')?.seq ?? 0))
    return stand(eid, Math.max(0, ...seqs))
  }).join(',') + (archived.length
    ? '/' + sha256(JSON.stringify(
      archived.map((b) => b.entity.eid).sort(),
    ))
    : '')
let archivesOf = (store: Store, sessions: string[]) =>
  sessions.length
    ? store.g.read(
      q`.entry.session=${sessions}&.archived .fields=entry.session`,
    )
    : Promise.resolve([])
// The standing of these sessions and the helpers drawn with them.
let workSessions = (h: Helper): string[] => [
  ...h.session ? [h.session] : [],
  ...h.children?.flatMap(workSessions) ?? [],
]

let descendantIds = async (
  store: Store,
  roots: Bundle[],
  seen = new Set<string>(),
): Promise<string[]> => {
  let own = roots.filter((b) =>
    !seen.has(b.entity.eid) && comp(b, 'spawned')?.quiet == null
  )
  if (!own.length) return []
  for (let b of own) seen.add(b.entity.eid)
  await descendantIds(store, await childrenOf(store, own), seen)
  return [...seen]
}

let capacityStanding = (capacity?: string) =>
  capacity ? `/${sha256(capacity)}` : ''

let capacityFor = async (
  store: Store,
  found: Awaited<ReturnType<typeof openedOf>>,
) => {
  let session = found.session?.entity.eid ??
    (found.task && await taskSession(store.g, found.task.entity.eid))
  return session ? await waitingForCapacity(store.g, session) : undefined
}

let standingOf = async (
  store: Store,
  sessions: Bundle[],
  entries: Bundle[],
  helpers: Helper[],
) => {
  let ids = [
    ...sessions.map((b) => b.entity.eid),
    ...helpers.flatMap(workSessions),
  ]
  return standing(
    ids,
    [...entries, ...helpers.flatMap(helperEntries)],
    await archivesOf(store, ids),
  )
}

/** Where the conversation `open` stands now, as {@link conversationOf} drew
 * it, when it is `who`'s: a page's socket opening asks it for the one the
 * page was drawn with, which reads the conversation again only when a line
 * landed meanwhile. */
export let standingAt = async (
  store: Store,
  open: string,
  who: Pick<Held, 'person' | 'space'>,
): Promise<string | undefined> => {
  if (!await inChat(store, open, who)) return undefined
  let found = await openedOf(store, open, true)
  let sessions = found.session
    ? [found.session]
    : found.task
    ? await sessionsOn(store.g, found.task.entity.eid)
    : []
  // The helpers drawn with them: in one session, those its shown lines
  // started, as conversationOf draws them.
  let calls = found.session
    ? await callsOf(store, found.session.entity.eid, TAKE)
    : undefined
  let helpers = [
    ...(await childrenOf(store, sessions, calls))
      .filter((b) => comp(b, 'spawned')?.quiet == null),
    ...found.session && calls
      ? await besideOf(store, found.session.entity.eid, calls)
      : [],
  ]
  let below = await descendantIds(store, helpers)
  let drawn = [...sessions.map((b) => b.entity.eid), ...below]
  let [newest, archived, capacity] = await Promise.all([
    Promise.all(drawn.map((eid) => newestStanding(store, eid))),
    archivesOf(store, drawn),
    capacityFor(store, found),
  ])
  return standing(drawn, newest.flat(), archived) +
    capacityStanding(capacity?.text)
}

// Lines `arrived` as the newest of `session`'s entries, numbered after them.
let newest = (arrived: Bundle[], entries: Bundle[], session: string) => {
  let last = Math.max(
    0,
    ...entries.map((b) => Number(comp(b, 'entry')?.seq ?? 0)),
  )
  return arrived.map((b, i) => ({
    ...b,
    entry: { session, seq: last + i + 1 },
  }))
}

// The person's words their conversation has not drawn yet: each request of
// theirs since its lines begin that no other session or task took, and whose
// line is not among those read nor before the newest of them, drawn after
// them as that line, under its id
// (`inputOf`). A page read while the Operator takes it in shows it, the line
// put in its place replaces it, and one taken in between the two reads here
// is still drawn. Those it has not answered (`waiting`) are the turn under
// way; one answered without being taken in, such as one refused, is not. An
// app's words are not the person's: the conversation has them as their
// notice (app-operator.ts `told`), and a break is a task of its own.
let arriving = async (
  store: Store,
  row: Bundle,
  entries: Bundle[],
  root?: string,
): Promise<{ lines: Bundle[]; waiting: Bundle[] }> => {
  let own = workingFrom(row)
  let person = String(own?.person ?? '')
  let record = !!(own?.record_app || own?.content_app)
  if (
    !person ||
    !record && row.entity.eid != (root ??
          await rootAt(store, await spaceOf(store) ?? '', person))
  ) return NOTHING
  let drawn = new Set(entries.map((b) => b.entity.eid))
  let since = String(comp(entries[0], 'created')?.at ?? '')
  let newest = q`${
    sub(since ? q`&.created.at>=${since}` : q``)
  }&?doc&?created&?failed&.order=-created.at&.limit=20`
  let requests = newestFirst(
    ...await Promise.all([
      store.g.read(
        q`.operator_request.person=${person}${
          sub(record ? q`&.operator_request.resume=${row.entity.eid}` : q``)
        }${sub(newest)}`,
      ),
      store.g.read(
        q`.operator_item.person=${person}&.operator_arrival${
          sub(record ? q`&.operator_arrival.resume=${row.entity.eid}` : q``)
        }${sub(ARRIVED)}${sub(newest)}`,
      ),
    ]),
  ).slice(0, 20).filter((r) => {
    let asked = cameOf(r)!
    return !(
      asked.session && asked.session != row.entity.eid || asked.task ||
      !record && (asked.channel == 'page' || asked.channel == 'chat') &&
        asked.resume ||
      SYSTEM_CHANNELS.has(String(asked.channel)) ||
      drawn.has(inputOf(r.entity.eid)) ||
      !String(comp(r, 'doc')?.body ?? '').trim()
    )
  }).reverse()
  // Words taken in before the newest line drawn are history, drawn or not:
  // the lines drawn need not run back to `since` (an app's older exchanges,
  // `withAppHistory`). One taken in after it came between the two reads.
  let last = Math.max(...entries.map((b) => Number(comp(b, 'entry')?.seq)))
  let taken = new Set(
    (await store.g.get(requests.map((r) => inputOf(r.entity.eid)), ['entry']))
      .flatMap((b) =>
        b && !b.tombstone && Number(comp(b, 'entry')?.seq) < last
          ? [b.entity.eid]
          : []
      ),
  )
  requests = requests.filter((r) => !taken.has(inputOf(r.entity.eid)))
  if (!requests.length) return NOTHING
  return arrivingLines(store.g, requests)
}
let NOTHING: { lines: Bundle[]; waiting: Bundle[] } = {
  lines: [],
  waiting: [],
}

// Static pages and readers that draw all their lines need whole chats.
// An opened fold first asks the current renderer which entries its row
// uses; only those notices can turn into a whole chat for that fold.
let whole = (everyone?: Named, wanted?: true | OpenedFold) => () =>
  !!everyone || wanted === true

let openedThreads = async (
  store: Store,
  picture: ConversationPicture,
  uses: string[],
  named: Named,
  channels: ChannelPictures,
) => {
  let source = new Set(uses)
  let held = [...picture.entries, ...picture.arriving ?? []].filter((b) =>
    source.has(b.entity.eid) &&
    (!picture.fold?.chat || comp(b, 'delivery')?.child == picture.fold.chat)
  )
  let { called, opens, threads } = picture.seen
  return {
    ...picture,
    seen: {
      ...picture.seen,
      threads: {
        ...threads,
        ...await threadsOf(store, held, named, channels, called, opens),
      },
    },
  }
}

/** How a conversation is read (`conversationOf`): `named` names its people,
 * and `everyone` reads any person's, for the platform's admin; `called` is
 * the Operator's name and `opens` where its helpers' conversations open;
 * `from` keeps every entry past that sequence, and `before` reads the newest
 * `take` entries before that one instead, the earlier lines a page asks for;
 * `wanted` is a reader of its lines as data, or the fold it opens; `root`
 * is the person's own conversation, `threaded` draws its outside chats'
 * marks and `app` keeps that app's exchanges within reach. */
export type Reading = {
  named?: Named
  everyone?: Named
  called?: string
  opens?: string
  from?: number
  before?: number
  mentions?: string
  take?: number
  wanted?: true | OpenedFold
  root?: string
  threaded?: boolean
  app?: string
  channels?: ChannelPictures
  /** whom a reply's parts are read as; without one they are drawn as their
   * places */
  reader?: { person: string; member: boolean }
}

// The rows each part of these entries shows, read as `reader`, so the first
// HTML draws what the page's graph would answer (@yaks/ux `Part`). A part
// whose query cannot be read is left to the page, which says its words.
let shownParts = async (
  store: Store,
  entries: Bundle[],
  reader: Reading['reader'],
): Promise<Record<string, Bundle[]> | undefined> => {
  if (!reader) return undefined
  let asked = entries.flatMap((b) =>
    parts(String(comp(b, 'content')?.body ?? ''))
  )
  if (!asked.length) return undefined
  let g = seenBy(store, reader)
  let dated = !!store.g.vocab.comp('created')
  let out: Record<string, Bundle[]> = {}
  let lines = new Map<string, string>()
  for (let part of asked) {
    let key = partKey(part), line = partAsks(part, dated)
    if (key && line) lines.set(key, line)
  }
  await Promise.all([...lines].map(async ([key, line]) => {
    try {
      out[key] = await g.read(asLine(line))
    } catch {
      // the page asks it again and says what it is told
    }
  }))
  return out
}

type ConversationRead = {
  task: string
  begun: string
  standing: string
  waiting: Bundle[]
  title?: string
  picture?: ConversationPicture
  helper?: HelperPage
  record?: boolean
}

let conversationPicture = async (
  store: Store,
  at: string,
  open: string,
  {
    named = nameless,
    everyone,
    called,
    opens = at,
    from,
    before,
    mentions,
    take,
    wanted,
    root,
    threaded = false,
    app,
    channels = {},
    reader,
  }: Reading = {},
): Promise<ConversationRead> => {
  let found = await openedOf(store, open, true)
  if (found.session) {
    let row = found.session
    let eid = row.entity.eid
    let helper = !!row.spawned
    let session = workingFrom(row)
    let record = !!(session?.record_app || session?.content_app)
    let { entries, more, ...began } = await historyOf(
      store,
      eid,
      Math.max(everyone || wanted === true ? SHOWN : TAKE, take ?? 0),
      from,
      before,
    )
    // Earlier lines are those alone: the app's exchanges and the words
    // arriving are the newest's.
    let earlier = before != null
    if (app && eid == root && !earlier) {
      entries = await withAppHistory(
        store,
        eid,
        app,
        entries,
        Math.min(60, Math.max(12, take ?? 0)),
      )
    }
    let calls = callsIn(entries)
    let [helped, beside] = await Promise.all([
      seenOf(store, [row], entries, channels, calls),
      earlier
        ? []
        : besideOf(store, eid, calls).then((rows) => helpedBy(store, rows)),
    ])
    let naming = await namingOf(
      store,
      withHelpers(entries, [...helped.helpers, ...beside]),
      named,
    )
    let arrived = helper || earlier
      ? NOTHING
      : await arriving(store, row, entries, root)
    let shown = [...entries, ...arrived.lines]
    // Words sent and not yet taken in are the turn under way: the newest
    // input, which the Operator answers next.
    let waiting = newest(arrived.waiting, entries, eid)
    let chat = threaded && !helper
      ? await chatMarks(store.g, shown, appLabels(store.chatApps))
      : await personalMarks(store.g, shown)
    let seen = seePicture({
      ...helped,
      // Words not yet taken in are drawn with the files they came with.
      files: { ...helped.files, ...await drawnFiles(store, arrived.lines) },
      helpers: workingPictures(helped.helpers, opens),
      threads: await threadsOf(
        store,
        entries,
        named,
        channels,
        called,
        opens,
        whole(everyone, wanted),
        naming.person ?? undefined,
      ),
      ...await channels.rooms?.(store, entries),
      parts: await shownParts(store, shown, reader),
      called,
      opens,
      mentions,
      // The admin's page has no script to fetch a fold as it opens.
      whole: !!everyone,
      // What the model was given is drawn only for the admin.
      ...everyone ? await askedOf(store, entries) : {},
      ...naming,
      chat,
    })
    let [page, self] = helper
      ? await Promise.all([
        helperPage(store, row, opens),
        helperPicture(store, { session: eid, entries }, opens),
      ])
      : []
    let capacity = (await capacityFor(store, found))?.text
    return {
      ...page ? { helper: page } : {},
      task: eid,
      begun: record ? eid : open,
      record,
      picture: {
        task: eid,
        title: helper || comp(row, 'session')?.task
          ? await titleAt(store, row)
          : comp(row, 'session')?.source
          ? { summary: true }
          : everyone
          ? { person: await sessionName(row, everyone) }
          : null,
        entries,
        arriving: arrived.lines,
        waiting,
        capacity,
        seen,
        beside: (await pictured(store, beside, opens))
          .flatMap((h) => 'picture' in h && h.picture ? [h.picture] : []),
        self,
        debug: everyone ? await metadataOf(store, entries) : undefined,
        // A subsequent read, or of earlier lines, holds every line it read.
        page: { take, all: from != null || earlier, more, ...began },
        at: Date.now(),
        ...readingLines(wanted),
      },
      waiting: [],
      standing: await standingOf(store, [row], entries, [
        ...helped.helpers,
        ...beside,
      ]) + capacityStanding(capacity),
    }
  }
  if (found.waiting) {
    return {
      task: '',
      begun: open,
      record: !!cameOf(found.waiting[0])?.resume &&
        ['page', 'chat'].includes(
          String(cameOf(found.waiting[0])?.channel),
        ),
      title: firstLine(found.waiting[0]),
      waiting: found.waiting,
      standing: '',
    }
  }
  let held = found.task
  if (!held) {
    return { task: '', begun: '', title: '', waiting: [], standing: '' }
  }
  let task = held.entity.eid
  let requests = await requested(store)
  let sessions = await sessionsOn(store.g, task)
  let ids = new Set(sessions.map((b) => b.entity.eid))
  let entries = await entriesOf(store, sessions)
  // The requests this conversation was asked in, first to last.
  let asked = requests.filter((r) =>
    ids.has(String(cameOf(r)?.session)) ||
    comp(r, 'operator_answer')?.task == task
  ).sort((a, b) =>
    String(comp(a, 'created')?.at ?? '').localeCompare(
      String(comp(b, 'created')?.at ?? ''),
    )
  )
  let helped = await seenOf(store, sessions, entries, channels)
  let naming = await namingOf(
    store,
    withHelpers(entries, helped.helpers),
    named,
  )
  let seen = seePicture({
    ...helped,
    helpers: workingPictures(helped.helpers, opens),
    threads: await threadsOf(
      store,
      entries,
      named,
      channels,
      called,
      opens,
      whole(everyone, wanted),
      naming.person ?? undefined,
    ),
    ...await channels.rooms?.(store, entries),
    parts: await shownParts(store, entries, reader),
    called,
    opens,
    mentions,
    whole: !!everyone,
    // What the model was given is drawn only for the admin.
    ...everyone ? await askedOf(store, entries) : {},
    ...naming,
    chat: await personalMarks(store.g, entries),
  })
  let capacity = (await capacityFor(store, found))?.text
  return {
    task,
    begun: asked[0]?.entity.eid ?? task,
    picture: {
      task,
      title: String(comp(held, 'doc')?.title ?? 'A request'),
      entries,
      seen,
      capacity,
      debug: everyone ? await metadataOf(store, entries) : undefined,
      page: { take },
      at: Date.now(),
      ...readingLines(wanted),
    },
    waiting: [],
    standing: await standingOf(store, sessions, entries, helped.helpers) +
      capacityStanding(capacity),
  }
}

let readingLines = (wanted: Reading['wanted']) =>
  wanted === true ? { lines: true } : wanted ? { fold: wanted } : {}

let folded = async (
  store: Store,
  picture: ConversationPicture,
  named = nameless,
  paint = paintHere,
  channels: ChannelPictures = {},
) =>
  picture.fold
    ? openedThreads(
      store,
      picture,
      await paint(
        'fold-sources',
        picture,
        () => foldSources(picture),
      ),
      named,
      channels,
    )
    : picture

/** Local reader of a conversation, with its lines available on demand. */
export let conversationOf = async (
  store: Store,
  at: string,
  open: string,
  reading: Reading = {},
): Promise<
  & Omit<ConversationRead, 'picture' | 'title'>
  & Partial<Pick<ReturnType<typeof drawConversation>, 'now' | 'aside'>>
  & {
    title: string
    html: string
    lines: (only?: string) => Lines | null
  }
> => {
  let { picture, ...read } = await conversationPicture(store, at, open, reading)
  let drawn = picture &&
    drawConversation(
      await folded(store, picture, reading.named, paintHere, reading.channels),
    )
  return {
    ...read,
    ...(drawn ?? {
      title: read.title ?? '',
      html: '',
      lines: () => null,
    }),
  }
}

// Streaming allocates an output row before its ask finishes, then edits that
// same sequence number. Keep those rows out of incremental frames until the
// ask releases them; fetch older deferred rows by identity if the tail moved.
let replyRows = async (
  store: Store,
  entries: Bundle[],
  deferred?: ReadonlySet<string>,
) => {
  let byId = new Map(entries.map((b) => [b.entity.eid, b]))
  let missing = [...deferred ?? []].filter((eid) => !byId.has(eid))
  let rows = missing.length
    ? [
      ...entries,
      ...await filled(store, missing.map((eid) => ({ entity: { eid } }))),
    ].sort((a, b) => seqOf(a) - seqOf(b))
    : entries
  let sourceOf = (b: Bundle) =>
    b.stream_item ? comp(b, 'output')?.source : undefined
  let sources = new Set(rows.flatMap((b) => {
    let source = sourceOf(b)
    return typeof source == 'string' && !byId.has(source) ? [source] : []
  }))
  if (sources.size) {
    let asks = await store.g.get([...sources], ['attempt', 'interrupted'])
    for (let b of asks) byId.set(b.entity.eid, b)
  }
  let pending = new Set(
    rows.filter((b) => {
      let source = sourceOf(b)
      let ask = typeof source == 'string' ? byId.get(source) : undefined
      return ask && attemptState(ask) == 'inflight'
    }).map((b) => b.entity.eid),
  )
  return { rows: rows.filter((b) => !pending.has(b.entity.eid)), pending }
}

/**
 * What a session's step changed, as its conversation's frame for the page's
 * socket: the lines past `from` (by `entry.seq`, the last 30 when unknown),
 * and the newest seq it covers, to start the next from. A helper's step
 * shows in the conversation that started it (`frame`), and on the helper's
 * own page (`own`), each with the helper's row (@yaks/session/ui `Work`);
 * `opens` is where a conversation opens by its id. Only a step past a known
 * `from` says anything aloud: the lines drawn when it is unknown are old
 * news.
 */
export let frameOf = async (
  store: Store,
  session: string,
  from?: number,
  named: Named = nameless,
  called?: string,
  opens?: string,
  threaded = false,
  space = '',
  deferred?: ReadonlySet<string>,
  paint: Paint = paintHere,
  channels: ChannelPictures = {},
): Promise<
  {
    seq: number
    go: Go[]
    pending: Set<string>
    frame: ReturnType<typeof stepFrame>
    own?: ReturnType<typeof stepFrame>
    above?: ReturnType<typeof stepFrame>[]
  } | null
> => {
  let [row] = await store.g.read(
    q`.entity.eid=${session}&.session&.fields=entity.eid,spawned.parent,spawned.call,spawned.quiet,works_for.person,operator_session.person,fork.request,stalled.fault`,
  )
  if (!row) return null
  // Every session is read from its own newest lines, and those past the
  // frame before.
  let { entries } = await historyOf(store, session, TAIL, from)
  let seq = Math.max(0, ...entries.map(seqOf))
  let marks = await marksOf(store, session)
  let active = (entries: Bundle[], names: ReturnType<typeof namer>) => {
    let steps = activitySteps(entries, names).filter((s) => s.running)
    let between = steps.length
      ? undefined
      : betweenCalls(session, entries, marks)
    return { [session]: between?.running ? [between] : steps }
  }
  let { rows, pending } = await replyRows(store, entries, deferred)
  let finalized = new Set(
    [...deferred ?? []].filter((eid) => !pending.has(eid)),
  )
  let go = await moveApps(
    store,
    goSteps(
      await withDrafts(store, entries),
      from ?? seq - TAIL,
      space,
      comp(row, 'fork')?.request as string | undefined,
    ),
  )
  // The session's own frame includes tool work already started at any launch it changed.
  let own = async (helper?: HelperPicture | null): Promise<StepPicture> => {
    let since = from ?? seq - 30
    let changed = rows.filter((b) =>
      seqOf(b) > since || finalized.has(b.entity.eid)
    )
    let calls = new Set(
      changed.flatMap((b) =>
        b.call
          ? [b.entity.eid]
          : b.result
          ? [String(comp(b, 'result')!.call)]
          : []
      ),
    )
    let helpers = await helpersBy(store, calls)
    let stands = await standsOf(store, session)
    let naming = await namingOf(
      store,
      withHelpers([...entries, ...stands], helpers),
      named,
    )
    return {
      task: await keyOf(store, session),
      entries: rows,
      from: since,
      seen: seePicture({
        ...row.stalled ? { stalled: true } : {},
        helpers: workingPictures(helpers, opens),
        threads: await threadsOf(
          store,
          changed,
          named,
          channels,
          called,
          opens,
        ),
        ...await channels.rooms?.(store, changed),
        files: await drawnFiles(store, changed),
        ...(threaded || workingFrom(row)?.person) &&
            changed.some((b) =>
              b.intake || calledOn(b) || b.call || b.output && !b.reasoning
            )
          ? { chat: await chatMarks(store.g, rows, appLabels(store.chatApps)) }
          : {},
        calls: await drawnCalls(store, changed, channels),
        called,
        opens,
        ...naming,
      }),
      helper,
      stands,
      finalized: [...finalized],
    }
  }
  let owner = await ancestors(store, row)
  if (!owner.length) {
    let pictures = [await own()]
    let [frame] = await paint('steps', pictures, () => drawSteps(pictures))
    return { seq, go, pending, frame }
  }
  let helper = await helperPicture(store, { session, entries }, opens)
  let pictures = await Promise.all([
    ...owner.map(({ parent, call }) =>
      parentStep(store, parent, call, {
        entries,
        active,
        from,
        named,
        called,
        opens,
        threaded,
      })
    ),
    own(helper),
  ])
  let drawn = await paint('steps', pictures, () => drawSteps(pictures))
  let self = drawn.pop()!
  return { seq, go, pending, frame: drawn[0], own: self, above: drawn.slice(1) }
}

let ancestors = async (store: Store, first: Bundle) => {
  let out: { parent: string; call?: string }[] = []
  let seen = new Set([first.entity.eid])
  let row: Bundle | undefined = first
  while (comp(row, 'spawned')?.quiet == null) {
    let link = comp(row, 'spawned')
    let parent = link?.parent
    if (typeof parent != 'string' || seen.has(parent)) break
    seen.add(parent)
    out.push({ parent, call: link?.call as string | undefined })
    ;[row] = await store.g.get([parent], ['spawned'])
  }
  return out
}

let parentStep = async (
  store: Store,
  parent: string,
  call: string | undefined,
  { entries, active, from, named, called, opens, threaded }: {
    entries: Bundle[]
    active: (entries: Bundle[], names: ReturnType<typeof namer>) => ActiveWork
    from?: number
    named: Named
    called?: string
    opens?: string
    threaded: boolean
  },
): Promise<StepPicture> => {
  let [step, stands, task, helpers] = await Promise.all([
    call ? store.g.get([call], ['call', 'entry', 'archived', 'created']) : [],
    standsOf(store, parent),
    keyOf(store, parent),
    call ? helpersBy(store, new Set([call])) : [],
  ])
  let source = step.filter((b) => comp(b, 'entry')?.session == parent)
  let naming = await namingOf(
    store,
    withHelpers([...source, ...stands, ...entries], helpers),
    named,
  )
  return {
    task,
    entries: source,
    started: { entries },
    from: from ?? 0,
    active: active(entries, namer(naming)),
    seen: seePicture({
      helpers: workingPictures(helpers, opens),
      ...threaded
        ? { chat: await chatMarks(store.g, source, appLabels(store.chatApps)) }
        : {},
      called,
      opens,
      ...naming,
    }),
    stands,
  }
}

// What a session's status reads, and when each line of it came, which a
// frame says what it is doing now from (@yaks/session `statusEntries`).
let standsOf = async (store: Store, session: string) =>
  (await import('@yaks/session')).statusEntries(store.g, session, ['created'])

// What a session's own row says of its end: a stop from outside leaves no
// entry to read it from.
let marksOf = async (store: Store, session: string) =>
  (await import('@yaks/session')).marksRead(store.g, session)

/** Where the Operator's conversations are drawn from: its name, and where a
 * conversation opens by its id (./operator-object.ts). */
export type Opens = {
  called?: string
  opens?: string
  threaded?: boolean
  slug?: string
}

/** Read tool values omitted from the transcript (`SLIM`) only for app
 * writes and deploys: the draft they wrote and whether a release committed. */
export let withDrafts = async (
  store: Pick<Store, 'g'>,
  entries: Bundle[],
): Promise<Bundle[]> => {
  let writes = new Map<string, string>(
    entries.flatMap((b) => {
      let tool = String(comp(b, 'call')?.to)
      return tool == deployTool || appWrites.has(tool)
        ? [[b.entity.eid, tool]]
        : []
    }),
  )
  let answers = entries.filter((b) =>
    writes.has(String(comp(b, 'result')?.call))
  ).map((b) => b.entity.eid)
  if (!answers.length) return entries
  let values = new Map(
    (await store.g.read(
      q`.entity.eid=${answers}&.fields=entity.eid,result.value`,
    )).map((b) => [b.entity.eid, comp(b, 'result')?.value]),
  )
  return entries.map((b) => {
    let raw = values.get(b.entity.eid)
    let tool = writes.get(String(comp(b, 'result')?.call))
    let draft = draftOf(raw)
    let value = tool == deployTool && releasedOf(raw)
      ? { deployed: true }
      : draft
      ? { draft }
      : undefined
    return value ? { ...b, result: { ...comp(b, 'result'), value } } : b
  })
}

let moveApps = async (store: Store, go: Go[]): Promise<Go[]> => {
  if (!go.length) return go
  let inputs = await store.g.get([...new Set(go.map((move) => move.turn))], [
    'intake',
  ])
  let byTurn = new Map(inputs.map((input) => [input.entity.eid, input]))
  return await Promise.all(go.map(async (move) => {
    let input = byTurn.get(move.turn)
    let request = input && await chatRequest(store.g, input)
    let app = cameOf(request)?.app
    return typeof app == 'string' ? { ...move, app } : move
  }))
}

// The transcript outlives a socket. Recover offers across its gap using
// the same successful tool results as a live step, limited to the reply tail.
let missedMoves = async (
  store: Store,
  after: string,
  standing: string,
  space: string,
): Promise<Go[]> => {
  let changed = standing.split('/')[0].split(',')
    .filter((at) => at && !covers(after, at))
    .map((at) => at.slice(0, at.lastIndexOf(':')))
  let moves = await Promise.all(changed.map(async (session) => {
    let [[row], entries] = await Promise.all([
      store.g.get([session], ['fork']),
      linesOf(store, session, TAIL),
    ])
    return goSteps(
      await withDrafts(store, entries),
      0,
      space,
      comp(row, 'fork')?.request as string | undefined,
    )
      .filter((move) => covers(standing, move.at) && !covers(after, move.at))
  }))
  return moveApps(store, moves.flat())
}

// One watch, its initial answer, and the reply it is hearing written.
type Watch = {
  sink: Sink
  id: string
  person: string
  talk: TalkWatch
  contentRoot?: string
  opened: string
  n: number
  ready: boolean
  missed: boolean
  standing?: string
  typing?: { session: string; id: string; seq: number }
  captions: Map<string, { seq: number; text: string }>
}

type Caption = Hearing & { person: string }

let captionEid = (w: Watch, line: string) =>
  derivedEid(`operator-hearing|${w.opened}|${line}`)

let captionFrame = (w: Watch, c: Hearing) => {
  let { line, task, call, via, app, said, start, text } = c
  let entity = captionEid(w, line)
  let old = w.captions.get(line)
  let seq = (old?.seq ?? -1) + 1
  let append = old && text.startsWith(old.text)
  w.captions.set(line, { seq, text })
  let transient: TransientFrame = {
    id: entity,
    entity,
    component: 'operatorHearing',
    property: 'text',
    seq,
    op: append ? 'append' : 'begin',
    text: append && old ? text.slice(old.text.length) : text,
  }
  let bundle = !old
    ? {
      entity: { eid: entity },
      operatorHearing: {
        line,
        task,
        call,
        via,
        app,
        ...said ? { said } : {},
        ...start == null ? {} : { start },
        text: '',
      },
    }
    : undefined
  return { bundle, transient }
}

let clearCaption = (w: Watch, line?: string) => {
  if (!line || !w.captions.delete(line)) return {}
  let ids = [captionEid(w, line)]
  return { gone: ids, transientReset: ids }
}

let hears = (w: Watch, c: Caption) =>
  !w.contentRoot && w.person == c.person &&
  (w.talk.task == null || w.talk.task == c.task)

/**
 * The person's conversations on this Operator, as their chat pages watch
 * them (@yaks/operator/operator-talk): each watch answered with its row,
 * where the conversation it shows stands, and each step after it the row
 * again with the step's frame, and a reply as it is written a transient on
 * it. A session's frames go to its owner's watches alone, computed once per
 * step from where the last left off (`frameOf`), and every frame leaves in
 * the order its step or words were told. Whether a person still writes in
 * the space is their socket's to say (operator-api.ts).
 */
export type OperatorFrames = {
  talks: Reached
  tell: (session: string, caption?: string) => Promise<void>
  hearing: (session: string, voice: VoiceLine, text: string) => Promise<void>
  typing: (
    session: string,
    text: string,
    turns?: string[],
    measured?: (frame: { at: number; ms: number; stages: string }) => void,
  ) => Promise<void>
}

export let operatorFrames = (
  store: Store,
  named: Named = nameless,
  place: () => Promise<Opens> = () => Promise.resolve({}),
  paint: Paint = paintHere,
  channels: ChannelPictures = {},
): OperatorFrames => {
  let told = new Map<string, { seq: number; pending: ReadonlySet<string> }>()
  // The replies being written, by session: whose, in which conversation,
  // and their words so far.
  let replies = new Map<
    string,
    {
      person: string
      task: string
      text: string
      writingChat?: Told['writingChat']
      turns?: string[]
    }
  >()
  let captions = new Map<string, Caption>()
  let held = new Map<Sink, Map<string, Watch>>()
  let quiet: Opening[] = []
  let all = () => [...held.values()].flatMap((m) => [...m.values()])
  let send = (w: Watch, frame: Omit<Frame, 'id'>) => {
    try {
      w.sink({ id: w.id, ...frame })
    } catch {
      // A page that has gone away hears nothing more.
    }
  }
  let eid = (w: Watch) => talkEid(w.person, w.talk)
  let row = (w: Watch, said: Omit<Told, 'opened' | 'n'> = {}) =>
    talkRow(w.person, w.talk, { opened: w.opened, n: w.n, ...said })
  let typed = (w: Watch, op: TransientFrame['op'], text?: string) => {
    let t = w.typing!
    return {
      id: t.id,
      entity: eid(w),
      component: 'operatorTalk',
      property: 'typing',
      seq: op == 'begin' ? t.seq = 0 : ++t.seq,
      op,
      ...text == null ? {} : { text },
    }
  }
  // The reply `w` hears written, ended.
  let ending = (w: Watch, session?: string): TransientFrame[] => {
    if (!w.typing || session && w.typing.session != session) return []
    let end = typed(w, 'end')
    w.typing = undefined
    return [end]
  }
  // `w` begins hearing the reply written in `session`, its words so far.
  let begin = (w: Watch, session: string) => {
    let reply = replies.get(session)!
    let end = ending(w)
    w.typing = { session, id: crypto.randomUUID(), seq: 0 }
    return {
      writing: reply.task,
      writingChat: reply.writingChat,
      turns: reply.turns ?? [],
      transient: [...end, typed(w, 'begin', reply.text)],
    }
  }
  // What is told goes out in the order it was told.
  let line: Promise<unknown> = Promise.resolve()
  let inOrder = <T>(work: () => T | Promise<T>): Promise<T> => {
    let done = line.then(work)
    line = done.catch(() => {})
    return done
  }
  let ownersOf = async (session: string) => {
    if (!all().length) return []
    let owner = await chatOwner(store, session)
    if (!owner) return []
    let related = all().filter((w) => w.person == owner.person)
    if (!related.some((w) => w.contentRoot)) return related
    let [row] = await store.g.get([session], ['spawned'])
    let belongs = new Set([
      session,
      ...(row ? await ancestors(store, row) : []).map((a) => a.parent),
    ])
    return related.filter((w) => !w.contentRoot || belongs.has(w.contentRoot))
  }
  // A step's frame on each of `watches`, ending only its finalized reply.
  let step = (
    watches: Watch[],
    frame: Record<string, unknown>,
    session?: string,
    go?: Go[],
    caption?: string,
  ) => {
    for (let w of watches) {
      if (!w.ready) {
        w.missed = true
        continue
      }
      let end = session ? ending(w, session) : []
      let reply = w.typing && replies.get(w.typing.session)
      let writing = reply &&
        (reply.task == frame.task || reply.writingChat?.root == frame.task)
      w.n++
      let onward = go?.filter((move) => !covers(w.standing, move.at))
      send(w, {
        bundles: [row(w, {
          step: writing || onward?.length
            ? {
              ...frame,
              ...writing ? { writing: true } : {},
              ...onward?.length ? { go: onward } : {},
            }
            : frame,
          ...reply
            ? {
              writing: reply.task,
              writingChat: reply.writingChat,
              turns: reply.turns,
            }
            : {},
        })],
        ...end.length ? { transient: end } : {},
        ...clearCaption(w, caption),
      })
    }
  }
  let close = (sink: Sink, id: string) => {
    held.get(sink)?.delete(id)
    if (!held.get(sink)?.size) held.delete(sink)
  }
  let open = (sink: Sink, id: string, line: string, read?: ReadOpts) => {
    let talk = talkAsked(line), person = read?.person
    let contentApp = (read as (ReadOpts & { contentApp?: string }) | undefined)
      ?.contentApp
    let contentRoot = contentApp && talk && person
      ? contentThread(talk.space, contentApp, person)
      : undefined
    let mine = held.get(sink) ?? new Map<string, Watch>()
    held.set(sink, mine)
    let w: Watch = {
      sink,
      id,
      person: typeof person == 'string' ? person : '',
      talk: talk ?? { space: '' },
      contentRoot,
      opened: crypto.randomUUID(),
      n: 0,
      ready: false,
      missed: false,
      captions: new Map(),
    }
    mine.set(id, w)
    let current = () => held.get(sink)?.get(id) === w
    void inOrder(async () => {
      if (!current()) return
      let space = await spaceOf(store)
      if (!current()) return
      if (
        !talk || !w.person || talk.space != space ||
        contentRoot && talk.task !== contentRoot
      ) {
        close(sink, id)
        return send(w, { bundles: [], reset: true })
      }
      let task = talk.task ??
        (talk.after != null ? await rootAt(store, space, w.person) : undefined)
      let standing = task
        ? await standingAt(store, task, { person: w.person, space })
        : undefined
      let go = talk.after != null && standing &&
          talk.after != standing.split('/')[0]
        ? await missedMoves(
          store,
          talk.after,
          standing,
          (await place()).slug ?? '',
        )
        : []
      if (!current()) return
      // A step told meanwhile is in no answer: the page reads it.
      w.standing = standing
      let stands = w.missed ? undefined : standing
      let [writing] = [...replies].filter(([session, r]) =>
        r.person == w.person && (!w.contentRoot || w.contentRoot == session)
      )
      let hearing = writing && begin(w, writing[0])
      let heard = [...captions.values()].filter((c) => hears(w, c))
        .map((c) => captionFrame(w, c))
      w.ready = true
      send(w, {
        bundles: [
          row(w, {
            ...stands == null ? {} : { standing: stands },
            ...talk.after != null ? { step: { task, go } } : {},
            ...hearing
              ? {
                writing: hearing.writing,
                writingChat: hearing.writingChat,
                turns: hearing.turns,
              }
              : {},
          }),
          ...heard.flatMap((c) => c.bundle ? [c.bundle] : []),
        ],
        reset: true,
        transientReset: [eid(w)],
        ...hearing || heard.length
          ? {
            transient: [
              ...hearing ? hearing.transient : [],
              ...heard.map((c) => c.transient),
            ],
          }
          : {},
      })
    }).catch((error) => {
      caught(error, { request: 'operator conversation watch' })
      if (current()) send(w, { refused: refusal(error) })
    })
  }
  // Marks and refreshed closing notices edit rows outside the step cursor.
  // Ask pages watching their conversation to read it again.
  store.g.use({
    name: 'operator-entry-marks',
    hooks: {
      effect: async (bundles) => {
        for (let b of bundles) {
          if (!(WAITS in b)) continue
          let session = b.entity.eid
          await inOrder(async () => {
            let watches = await ownersOf(session)
            if (watches.length) {
              step(watches, {
                task: await keyOf(store, session),
                refresh: true,
              })
            }
          })
        }
        let slots = bundles.filter((b) => 'build_slot' in b || 'failed' in b)
        if (slots.length && all().length) {
          let rows = await store.g.get(slots.map((b) => b.entity.eid), CAME)
          for (let r of rows) {
            let person = cameOf(r)?.person
            if (!person) continue
            await inOrder(() =>
              step(
                all().filter((w) => w.person == person),
                { task: r.entity.eid, refresh: true },
              )
            )
          }
        }
        let ids = bundles.filter((b) =>
          'archived' in b || comp(b, 'delivery')?.through ||
          'operator_contact' in b || 'verified' in b || 'cancelled' in b ||
          'declined' in b
        ).map((b) => b.entity.eid)
        if (ids.length && all().length) {
          let entries = await store.g.get(ids, ['entry'])
          let sessions = new Set(
            entries.flatMap((b) =>
              b.entry ? [String(comp(b, 'entry')!.session)] : []
            ),
          )
          for (let session of sessions) {
            await inOrder(async () =>
              step(await ownersOf(session), {
                task: await keyOf(store, session),
                refresh: true,
              })
            )
          }
        }
        return bundles
      },
    },
  })
  let talks: Reached = {
    open: (sink, id, line, read) => open(sink, id, line, read),
    restore: (openings, hold) => {
      if (hold) quiet.push(...openings)
      else for (let o of openings) open(o.sink, o.id, String(o.query), o.opts)
    },
    resume: () => {
      for (let o of quiet.splice(0)) {
        open(o.sink, o.id, String(o.query), o.opts)
      }
    },
    close,
    drop: (sink) => void held.delete(sink),
    hear: () => Promise.resolve(),
    watching: () => all().length > 0,
  }
  return {
    /** the watches of conversations (operator-api.ts) */
    talks,
    /** a session's step landed */
    tell: (session: string, caption?: string) =>
      inOrder(async () => {
        if (caption) captions.delete(caption)
        let before = told.get(session)
        let watches = await ownersOf(session)
        if (
          !watches.length && !replies.has(session) && !before?.pending.size
        ) return
        let { called, opens, threaded, slug } = await place()
        let made = await frameOf(
          store,
          session,
          before?.seq,
          named,
          called,
          opens,
          threaded,
          slug,
          before?.pending,
          paint,
          channels,
        )
        if (!made) return
        let { seq, pending } = made
        told.set(session, { seq, pending })
        let ended = !caption && !pending.size
        if (ended) replies.delete(session)
        // Each page keeps the frame for the conversation it shows: a helper's
        // step goes to the conversation that started it and to its own, each
        // saying where the session stands after it.
        // A frame is written once for every socket it goes to (`once`): its
        // lines, too, which a page's own moves (`go`) carry beside them.
        let at = stand(session, made.seq)
        for (
          let frame of [
            made.frame,
            ...made.above ?? [],
            ...made.own ? [made.own] : [],
          ]
        ) {
          let { lines } = frame.operator as { lines?: object }
          if (lines && typeof lines == 'object') once(lines)
          step(
            watches.filter((w) =>
              !w.contentRoot || w.contentRoot == frame.operator.task
            ),
            once({ ...frame.operator, at, ...caption ? { caption } : {} }),
            ended ? session : undefined,
            made.go,
            caption,
          )
        }
      }),
    /** The caller's recognized words, before their final line lands. */
    hearing: (session: string, voice: VoiceLine, text: string) =>
      inOrder(async () => {
        let old = captions.get(voice.line)
        if (!text.trim()) {
          if (!old) return
          captions.delete(voice.line)
          for (let w of all()) {
            if (w.captions.has(voice.line)) {
              send(w, clearCaption(w, voice.line))
            }
          }
          return
        }
        if (old?.text == text) return
        let person = old?.person ?? (await chatOwner(store, session))?.person
        if (!person) return
        let task = old?.task ?? await keyOf(store, session)
        let heard = { ...voice, person, task, text }
        captions.set(voice.line, heard)
        for (let w of all()) {
          if (!w.ready || !hears(w, heard)) continue
          let f = captionFrame(w, heard)
          send(w, {
            ...f.bundle ? { bundles: [f.bundle] } : {},
            transient: [f.transient],
          })
        }
      }),
    /** words of a reply written in a session, stored, until its step lands */
    typing: (
      session: string,
      text: string,
      turns?: string[],
      measured?: (frame: { at: number; ms: number; stages: string }) => void,
    ) => {
      let at = Date.now()
      return inOrder(async () => {
        let started = Date.now()
        let reply = replies.get(session)
        let first = !reply
        let resolved = started
        if (!reply) {
          let [owner, task, [fork]] = await Promise.all([
            chatOwner(store, session),
            keyOf(store, session),
            store.g.get([session], ['fork', 'spawned']),
          ])
          if (!owner) return
          resolved = Date.now()
          let parent = comp(fork, 'spawned')?.parent
          let turn = turns?.at(-1)
          let input = comp(fork, 'fork')?.request ??
            (turn ? inputOf(turn) : undefined)
          let [row] = typeof input == 'string'
            ? await store.g.get([input], ['entry', 'intake', 'content'])
            : []
          let mark = row &&
            comp(row, 'entry')?.session == (parent ?? session) &&
            (await chatMarks(store.g, [row], appLabels(store.chatApps)))[
              row.entity.eid
            ]
          reply = {
            person: owner.person,
            task,
            text: '',
            turns,
            ...mark && mark.app
              ? {
                writingChat: {
                  app: mark.app,
                  quote: mark.quote,
                  ...mark.origin ? { origin: mark.origin } : {},
                  to: String(input),
                  root: typeof parent == 'string'
                    ? await keyOf(store, parent)
                    : task,
                },
              }
              : {},
          }
          replies.set(session, reply)
        }
        let labeled = Date.now()
        reply.text += text
        let sent = false
        for (let w of all()) {
          if (
            w.person != reply.person || !w.ready ||
            w.contentRoot && w.contentRoot != session
          ) continue
          sent = true
          if (w.typing?.session == session) {
            send(w, { transient: [typed(w, 'append', text)] })
            continue
          }
          let { transient, ...writing } = begin(w, session)
          send(w, { bundles: [row(w, writing)], transient })
        }
        if (first && sent) {
          measured?.({
            at,
            ms: Date.now() - at,
            stages: [
              `queue;dur=${started - at}`,
              `session;dur=${resolved - started}`,
              `message;dur=${labeled - resolved}`,
            ].join(', '),
          })
        }
      })
    },
  }
}

// Each conversation keeps its own draft, at `operator:<conversation>`; a
// draft named for no conversation is the one the chat app kept before.
let placeOf = (b: Bundle) => {
  let place = String((b.draft as { place?: string })?.place ?? '')
  return /^operator(:|$)/.test(place) ? place : 'operator'
}
let drafts = (bundles: Bundle[], person: string) =>
  bundles.filter((b) => b.draft).map((b) => {
    let typed = b.typed as {
      over?: string
      writer?: string
      order?: number
      confirmed?: number
    } | undefined
    let { writer, order, confirmed } = typed ?? {}
    return {
      entity: { eid: draftEid(person, placeOf(b)) },
      draft: {
        by: person,
        place: placeOf(b),
        text: String((b.draft as { text?: string })?.text ?? ''),
      },
      typed: {
        over: String(typed?.over ?? ''),
        ...(typeof writer == 'string' && Number.isSafeInteger(order)
          ? {
            writer,
            order,
            ...Number.isSafeInteger(confirmed) ? { confirmed } : {},
          }
          : {}),
      },
      $actor: { by: person },
    }
  })

/** Words sent from a screen of yaks.app, as their door hands them on. */
export type Sent = {
  say?: string
  request?: Partial<Request>
  options?: Receiving
  draft?: Bundle[]
}

// The conversation of an app's record that words sent to `open` carry on, or
// nothing where it is no such conversation of theirs.
let recordOf = async (store: Store, held: Held, open: string) => {
  let own = (id: string) => owns(store, id, held)
  if (!await own(open)) return
  let [thread] = await store.g.get([open], [...WORKS, ...CAME])
  let origin = workingFrom(thread)?.record_app ? open : cameOf(thread)?.resume
  if (typeof origin != 'string') return
  let [session] = await store.g.get([origin], WORKS)
  return !session ||
      workingFrom(session)?.record_app && await own(origin)
    ? origin
    : undefined
}

/** What `held` sent, taken in as theirs, or nothing where it names what is
 * not. How the words came is said here, never by who sends them: whether they
 * have an administrator's authority, and from a content panel, which
 * conversation they are for. `fresh` says they were not here already. */
export let intake = async (
  store: Store,
  held: Held,
  { say, request, options, draft }: Sent,
  armed: () => Promise<void> | undefined,
  threaded = false,
): Promise<
  { request: string; fresh: boolean; bundles?: Bundle[] } | undefined
> => {
  let { person, space, contentApp } = held
  let own = (id: string) => owns(store, id, held)
  let asked = {
    ...request as Request,
    person,
    space,
    administrative: held.administrative === true,
  }
  if (contentApp) {
    asked.channel = CONTENT_CHAT
    asked.about = contentApp
    asked.resume = contentThread(space, contentApp, person)
    asked.administrative = false
  } else if (
    asked.channel == CONTENT_CHAT || asked.channel == PROPOSAL_REVIEW
  ) return
  if (asked.channel == 'chat' && (threaded || asked.app)) asked.threaded = true
  else delete asked.threaded
  if (asked.channel == 'chat' && asked.resume) {
    asked.resume = await recordOf(store, held, asked.resume)
    if (!asked.resume) return
  }
  if (options?.replyTo && !await own(options.replyTo.id)) return
  let also = Array.isArray(draft) ? drafts(draft, person) : undefined
  let allowed = await Promise.all(
    (also ?? []).map((b) => placed(store, placeOf(b), held)),
  )
  if (!allowed.every(Boolean)) return
  let [old] = options?.id ? await store.g.get([options.id]) : []
  if (old && !await own(old.entity.eid)) return
  let { receive } = await import('./operator-receive.ts')
  let id = await elapsed(
    'operator_intake_wait',
    () =>
      receive(store, asked, String(say ?? ''), {
        ...options,
        ...also ? { also } : {},
      }),
  )
  await elapsed('operator_arm_wait', async () => await armed())
  return {
    request: id,
    fresh: !cameOf(old),
    ...also
      ? { bundles: await store.g.get(also.map((b) => b.entity.eid)) }
      : {},
  }
}

/** The rows a send wrote through the store's `/apply`
 * (@yaks/operator/operator-send), taken in as {@link intake} does. */
export let sentIn = (
  store: Store,
  held: Held,
  space: Pick<Space, 'store'>,
  { id, say, request, files = [], replyTo, draft }: Sending,
  armed: () => Promise<void> | undefined,
  threaded = false,
): ReturnType<typeof intake> =>
  intake(
    store,
    held,
    {
      say,
      request: { ...request, files: files.map((f) => keptOf(space, f)) },
      options: { id, replyTo },
      draft,
    },
    armed,
    threaded,
  )

/** What the platform's admin inspects here (@yaks/operator/operator-inspect),
 * whoever's it is. It only reads, so the gateway can repeat it. */
export let inspectIn = async (
  { store, named }: Reader,
  { person, space }: Pick<Held, 'person' | 'space'>,
  { read, details, open }: Inspecting,
): Promise<Inspected> =>
  read == 'work' ? { work: await workOf(store, space, person, named) } : {
    spending: await spendingOf(store, space, person, named, Date.now(), {
      details,
      open,
    }),
  }

/** Every row an older release wrote moved now, for a caller that needs them. */
export let caughtUp = async (store: Store): Promise<void> => {
  await channeled(store.g, store.marks)
  await escalationsMoved(store)
}

let noConversation = () => {
  let summary = 'That conversation is missing.'
  let detail = 'Read with no task to list your recent ' +
    'tasks and conversations in this space, and pass one of their ids. ' +
    'A conversation started in another space is read there.'
  return Response.json(
    { message: `${summary}\n${detail}`, summary, detail },
    {
      status: 404,
    },
  )
}

/** The conversation `args.open` names, or with none named the person's own,
 * which `root` names either way, begun or not; with `updates`, the person's
 * Updates beside it. */
export let conversationRead = async (
  operator: Reader,
  held: Held,
  args: Record<string, unknown>,
  threaded = false,
  paint: Paint = paintHere,
  channels: ChannelPictures = {},
): Promise<Response> => {
  let { person, space: spaceId } = held
  let { store } = operator
  await caughtUp(store)
  // The platform's admin, inspecting: every person's conversations, each
  // called by whose it is.
  let everyone = args.everyone === true && held.administrative
    ? operator.named
    : undefined
  let root = held.contentApp
    ? contentThread(spaceId, held.contentApp, person)
    : await rootAt(store, spaceId, person)
  let open = held.contentApp ? root : String(args.open || root)
  let activity = args.activity === true && person
    ? import('./operator-activity.ts').then((
      { operatorActivity },
    ) =>
      operatorActivity(
        seenBy(store, { person, member: writes(held.role ?? null) }),
        person,
      )
    ).catch((error) => {
      caught(error, { request: 'operator activity', space: spaceId })
      return undefined
    })
    : undefined
  // What came from the conversation opened is read once it is open.
  let news = async (chat?: string) => {
    if (args.updates !== true) return {}
    if (args.updateCounts === true) {
      return {
        updates: await updateCounts(store, person, spaceId, root, chat),
      }
    }
    let read = await updatesOf(store, person, spaceId)
    return {
      updates: chat ? await openedIn(store, person, read, chat) : read,
    }
  }
  if (!everyone && !await inChat(store, open, held)) {
    return args.open ? noConversation() : Response.json({
      ...EMPTY_CONVERSATION,
      html: '',
      lines: null,
      root,
      ...await news(),
      activity: await activity,
    })
  }
  let sequence = (n: unknown) =>
    typeof n == 'number' && Number.isFinite(n) ? n : undefined
  let { picture, ...read } = await conversationPicture(
    store,
    String(args.at ?? ''),
    open,
    {
      named: operator.named,
      channels,
      everyone,
      reader: person && !everyone
        ? { person, member: writes(held.role ?? null) }
        : undefined,
      called: held.called,
      opens: typeof args.opens == 'string' ? args.opens : undefined,
      from: sequence(args.from),
      before: sequence(args.before),
      mentions: typeof args.mentions == 'string' ? args.mentions : undefined,
      take: typeof args.take == 'number' && args.take > 0
        ? args.take
        : undefined,
      wanted: typeof args.line == 'string'
        ? {
          line: args.line,
          ...typeof args.chat == 'string' ? { chat: args.chat } : {},
        }
        : args.lines
        ? true
        : undefined,
      root,
      threaded: root == open || threaded && !!everyone,
      app: typeof args.app == 'string' && root == open ? args.app : undefined,
    },
  )
  let found = picture &&
    await folded(store, picture, operator.named, paint, channels)
  let input = found && { ...found, data: args.data === true }
  let drawn = input &&
    await paint('conversation', input, () => conversationDrawing(input))
  // One line as data, for a page opening a fold of it.
  if (typeof args.line == 'string') {
    return Response.json({ lines: drawn?.lines ?? null })
  }
  return Response.json({
    root,
    html: '',
    ...read,
    ...drawn,
    ...args.lines ? { lines: drawn?.lines ?? null } : {},
    ...await news(read.task || undefined),
    activity: await activity,
  })
}

/** A person's request of the Operator, answered from its store; only `stop`
 * asks the Operator itself, which its object makes for what it runs
 * (./operator-object.ts `work`). */
export let operatorRequest = async (
  operator: Pick<Reader, 'store'>,
  held: Held,
  path: string,
  args: Record<string, unknown>,
  armed: () => Promise<void> | undefined,
  threaded = false,
  channelTakes: (channel: string) => Promise<boolean> = () =>
    Promise.resolve(false),
): Promise<Response | null> => {
  let { store } = operator
  await caughtUp(store)
  // Words a channel's door takes in itself go to the Operator (./routes.ts
  // `Lent.heard`).
  if (
    path == '/operator/receive' &&
    (held.contentApp || !await channelTakes(
      String((args.request as Request | undefined)?.channel),
    ))
  ) {
    let taken = await intake(store, held, args as Sent, armed, threaded)
    if (!taken) return noConversation()
    let { fresh, ...answer } = taken
    return Response.json(answer, { status: fresh ? 202 : 200 })
  }
  return null
}

/** What operator_read answers `held` (`operatorRead`), old rows moved first.
 * An id naming nothing here is answered as a missing conversation is, with the
 * recent ones to choose from, its own words leading. Another person's work
 * reads as missing as nothing does. */
export let historyIn = async (
  store: Store,
  held: OperatorReader,
  args: Record<string, unknown>,
): Promise<OperatorRead> => {
  await caughtUp(store)
  let summary = `No operator task or conversation ${args.task} of yours ` +
    'is in this space.'
  try {
    let read = await operatorRead(store, held, args)
    if (read) return read
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    summary = e.message
  }
  let { tasks, conversations } = await operatorListing(store, held)
  let choices = [...tasks.slice(0, 3), ...conversations.slice(0, 3)]
    .map((r) => r.entity.eid)
  let detail = `Read again with no task, using ${
    JSON.stringify({ space: held.space })
  }. Set task to the matching row's entity.eid from tasks or conversations. `
  detail += choices.length
    ? `Recent IDs you can read include ${choices.join(', ')}. `
    : 'You have no recent tasks or conversations in this space. '
  detail +=
    "On a connector refusal, tool_refusal.session can be the connector's instrument ID. " +
    'Read work using the task or session ID from operator_chat, operator_run ' +
    'or operator_helper, or a known transcript line ID, in the space where it was recorded. ' +
    'For an Operator session in a tracker error or turn timing, pass its session as task ' +
    'and its space or space_id as space.'
  return { missing: { summary, detail } }
}

type OperatorReader = Pick<Held, 'person' | 'space' | 'administrative'>

let readableBy = (store: Store, held: OperatorReader, id: string) =>
  held.administrative === true || owns(store, id, held)

/** What the id a caller names opens (`openedOf`), for operator_read and
 * operator_chat: by any address of it, `T-12` as its eid. Undefined where
 * `held` may not read it, as where nothing has that id. */
export let openedTo = async (
  store: Store,
  held: OperatorReader,
  id: string,
): Promise<
  ({ open: string } & Awaited<ReturnType<typeof openedOf>>) | undefined
> => {
  let [open] = await addressed(store.g, [id])
  if (!await readableBy(store, held, open)) return
  let found = await openedOf(store, open)
  let row = found.session ?? found.task
  if (
    row && row.entity.eid != open &&
    !await readableBy(store, held, row.entity.eid)
  ) return
  return { open, ...found }
}

let operatorListing = async (store: Store, held: OperatorReader) => {
  let mine = async (query: Line) => {
    let rows = await store.g.read(query)
    let allowed = await Promise.all(
      rows.map((r) => readableBy(store, held, r.entity.eid)),
    )
    return rows.filter((_, i) => allowed[i])
  }
  let [tasks, conversations, set] = await Promise.all([
    mine(q`.task ?doc .order=-created.at .limit=20`),
    mine(
      q`(.works_for|.operator_session) !session.source ?works_for ?operator_session ?session ?updated .order=-updated.at .limit=20`,
    ),
    wakesFor(store.g, held.person),
  ])
  return {
    tasks,
    conversations,
    wakes: set.filter((b) => !b.watch),
    subscriptions: set.filter((b) => b.watch),
  }
}

/**
 * operator_read: this space's newest tasks and conversations that `held`
 * may read (the platform's admin every person's), with the wake-ups and
 * subscriptions set for `held` that will fire again, or one of them as
 * @yaks/session's `conversation_read` reads it whole, found as the chat
 * app finds it (a task, a conversation, a helper, any line of one, or a
 * request no session has taken yet, which reads alone as it waits). Entries
 * read newest first within a bounded page, including incremental `since`
 * reads. Task comments and sessions have their own pages. Model snapshots are
 * left out unless `context`. Missing and inaccessible work read alike.
 */
export let operatorRead = async (
  store: Store,
  held: OperatorReader,
  args: Record<string, unknown>,
): Promise<OperatorRead | null> => {
  if (typeof args.task != 'string' || !args.task) {
    return operatorListing(store, held)
  }
  let found = await openedTo(store, held, args.task)
  if (!found) return null
  let { open } = found
  let row = found.session ?? found.task
  let section = args.section
  let options = {
    before: typeof args.before == 'string' ? args.before : undefined,
    since: typeof args.since == 'string' ? args.since : undefined,
    context: args.context === true,
    limit: typeof args.limit == 'number' ? args.limit : undefined,
    maxBytes: typeof args.maxBytes == 'number' ? args.maxBytes : undefined,
    section: section === 'comments'
      ? 'comments' as const
      : section === 'sessions'
      ? 'sessions' as const
      : undefined,
  }
  if (row) {
    let capacity = await capacityFor(store, found)
    let page = await conversationPage(
      store.g,
      row,
      options,
      capacity ? pageBytes({ capacity }) - 1 : 0,
    )
    return capacity ? { ...page, capacity } : page
  }
  if (!found.waiting) return null
  let answer = { waiting: found.waiting }
  let bytes = pageBytes(answer)
  return bytes <= pageLimits(options).maxBytes
    ? answer
    : { oversized: { eid: open, bytes } }
}
