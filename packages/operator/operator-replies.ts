import type { Progress } from '@yaks/effects/progress'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line, sub } from '@yaks/query'
import { progress, type Run } from '@yaks/effects/progress'
import { appendEntry, textOf } from '@yaks/session'
import { besideCall } from '@yaks/session/conversation-data'
import { inputOf } from '@yaks/session/intake'
import type { MessageApp } from '@yaks/ui/parts'
import type { ReplyReference } from './entry-actions.ts'
import { type Host, spaceHost, url } from '@yaks/platform/host'
import { monogram } from '@yaks/dashboard/monogram'
import { transcribed } from './operator-voice.ts'
import { appMark, type MarkedApp } from '@yaks/platform/routes'
import { aboutPath } from '@yaks/dashboard/space-switch'
import { calledOn, scheduledNotice } from './operator-source.ts'
import { CONTENT_CHAT } from './operator-panel.ts'
import { ASKED, askedOf, newestFirst } from './operator-arrival.ts'

let part = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

export let intakeProgress = (run: Run, refused?: string): Progress =>
  progress(run, {
    kept: 'Your message is saved.',
    pending: 'The Operator will start soon.',
    retrying:
      'The Operator couldn’t start a reply. We’ll try again automatically.',
    failed: refused ??
      'The Operator couldn’t start a reply. The team has been notified. Automatic retries have stopped.',
  })

/** Which spaces opted into Operator reply threads. */
export let threadChat = (spaces: string | undefined, space: string): boolean =>
  spaces?.split(',').some((id) => id.trim() == space) ?? false

/** A person-facing reply is model context when it opens or closes the work. */
export let replyNotice = async (
  g: Graph,
  parent: string,
  child: string,
  input: string,
  final: boolean,
): Promise<Pick<Bundle, 'notice' | 'operator_reply'>> => {
  let previous = final ? [] : await g.read(
    line`.entry.session=${parent}&.delivery.child=${child}&.operator_reply.to=${input}&.limit=1&.fields=entity.eid`,
  )
  return {
    operator_reply: { to: input },
    notice: {
      child,
      ...previous.length ? { display_only: true } : {},
    },
  }
}

export let chatRequest = async (
  g: Graph,
  input: Bundle,
): Promise<Bundle | undefined> => {
  let item = part(input, 'intake')?.item
  if (typeof item != 'string') return
  let [row] = await g.get([item], [...ASKED, 'doc', 'created'])
  let channel = askedOf(row)?.channel
  return channel == 'chat' || channel == CONTENT_CHAT ? row : undefined
}

/** Earlier app exchanges omitted from the fork's inherited model window.
 * Newer requests or replies may have arrived while the fork was being started. */
export let appRecap = async (
  g: Graph,
  input: Bundle,
  visible: ReadonlySet<string>,
): Promise<string | undefined> => {
  let request = await chatRequest(g, input)
  let asked = askedOf(request)
  let app = asked?.app
  let parent = part(input, 'entry')?.session
  let seq = Number(part(input, 'entry')?.seq)
  if (!asked?.threaded || typeof app != 'string' || typeof parent != 'string') {
    return
  }
  let person = String(asked.person)
  let until = line`&.created.at<=${
    String(part(request, 'created')?.at)
  }&.order=-created.at&.limit=12&?doc&?created`
  let requests = newestFirst(
    ...await Promise.all([
      g.read(
        line`.operator_request.session=${parent}&.operator_request.person=${person}&.operator_request.channel=chat&.operator_request.app=${app}${
          sub(until)
        }`,
      ),
      g.read(
        line`.operator_arrival.session=${parent}&.operator_item.person=${person}&.operator_arrival.channel=chat&.operator_screen.app=${app}${
          sub(until)
        }`,
      ),
    ]),
  ).slice(0, 12)
  if (!requests.length) return
  let byInput = new Map(requests.map((b) => [inputOf(b.entity.eid), b]))
  let inputs = await g.get([...byInput.keys()], ['entry', 'archived'])
  let allowed = inputs.filter((b) =>
    !b.archived && part(b, 'entry')?.session == parent &&
    Number(part(b, 'entry')?.seq) < seq
  )
  if (!allowed.length) return
  let forks = await g.read(
    line`.spawned.parent=${parent}&.fork.request=${
      allowed.map((b) => b.entity.eid)
    }&.fields=fork.request`,
  )
  if (!forks.length) return
  let from = new Map(
    forks.map((b) => [b.entity.eid, String(part(b, 'fork')?.request)]),
  )
  let reports = await g.read(
    line`.entry.session=${parent}&.entry.seq<${seq}&.delivery.child=${[
      ...from.keys(),
    ]}&.delivery.outcome=settled&!archived&.order=-entry.seq&.fields=delivery.child,content.body`,
  )
  let latest = new Map<string, Bundle>()
  for (let report of reports) {
    let id = from.get(String(part(report, 'delivery')?.child))
    if (id && !latest.has(id)) latest.set(id, report)
  }
  let recaps: string[] = []
  let budget = 8_000
  for (let [id, past] of byInput) {
    let report = latest.get(id)
    if (!report || visible.has(id) && visible.has(report.entity.eid)) continue
    let said = part(past, 'doc')?.body
    let result = part(report, 'content')?.body
    if (
      typeof said != 'string' || typeof result != 'string' || !result.trim()
    ) {
      continue
    }
    let date = String(part(past, 'created')?.at ?? '').slice(0, 16) + 'Z'
    let child = String(part(report, 'delivery')?.child)
    let recap =
      `${date} · conversation ${child}\nPerson:\n${said}\n\nOperator report:\n${result}`
    if (recap.length > budget) continue
    recaps.push(recap)
    budget -= recap.length
    if (recaps.length == 4) break
  }
  return recaps.length
    ? `Earlier in ${app}\n\n${recaps.reverse().join('\n\n')}`
    : undefined
}

/** Recent lines spoken in a voice call while an app was open. */
export let recentAppCalls = async (
  g: Graph,
  session: string,
  app: string,
  count: number,
): Promise<string[]> =>
  (await g.read(
    line`.entry.session=${session}&(.voice_call.app=${app}|.operator_call.app=${app})&.order=-entry.seq&.limit=${count}&.fields=entity.eid`,
  )).map((row) => row.entity.eid)

/** The most recent chat inputs about an app in the person's conversation. */
export let recentAppInputs = async (
  g: Graph,
  session: string,
  app: string,
  count: number,
): Promise<string[]> => {
  let channels = ['chat', CONTENT_CHAT]
  let newest =
    line`&.order=-created.at&.limit=${count}&.fields=entity.eid,created.at`
  return newestFirst(
    ...await Promise.all([
      g.read(
        line`.operator_request.session=${session}&.operator_request.channel=${channels}&.operator_request.app=${app}${
          sub(newest)
        }`,
      ),
      g.read(
        line`.operator_arrival.session=${session}&.operator_arrival.channel=${channels}&.operator_screen.app=${app}${
          sub(newest)
        }`,
      ),
    ]),
  ).slice(0, count).map((request) => inputOf(request.entity.eid))
}

export type ChatMark = {
  app?: string
  origin?: MessageApp
  to?: string
  /** Where to stop reading earlier history when following the quote. */
  toSeq?: number
  quote?: string
  /** A person's reference stays with their message outside any thread. */
  replyTo?: ReplyReference & { own?: boolean }
  /** a step of the work that answers words written in `app`, which is no
   * message itself: an app's panel shows it with that app's messages */
  work?: true
  /** A completed fork card is new to the reader like a reply. */
  report?: true
}

export let chatApp = (
  env: Host,
  space: string,
  app: MarkedApp,
): MessageApp => ({
  title: app.title,
  href: url(env, aboutPath(space, app.slug) + '#app'),
  icon: app.source == null
    ? `data:image/svg+xml,${encodeURIComponent(monogram(app.title, app.eid))}`
    : appMark(`https://${spaceHost(env, space)}/${app.slug}`, app),
})

export type ChatApps = () => Promise<Map<string, MessageApp>>

// The whole selection stays on the request. Only its preview travels with a row.
export let replyPreview = (text: string): string => {
  let first = text.trim().split('\n', 1)[0]
  return first.length > 96 ? first.slice(0, 95) + '…' : first
}

let requestsOf = async (
  g: Pick<Graph, 'get'>,
  inputs: Bundle[],
  also: string[] = [],
) => {
  let items = inputs.flatMap((b) => {
    let item = part(b, 'intake')?.item
    return typeof item == 'string' ? [item] : []
  })
  let requests = items.length
    ? await g.get([...new Set(items)], ['operator_reply', ...also])
    : []
  return new Map(requests.map((b) => [b.entity.eid, b]))
}

/** A person's replies, including the sender and position of an original
 * outside the current window. Shared by plain and threaded conversations. */
export let personalMarks = async (
  g: Pick<Graph, 'get'>,
  entries: Bundle[],
  known?: Map<string, Bundle>,
): Promise<Record<string, ChatMark>> => {
  let requests = known ?? await requestsOf(g, entries)
  let marks: Record<string, ChatMark> = {}
  if (!requests.size) return marks
  let written = entries.flatMap((b) => {
    let request = requests.get(String(part(b, 'intake')?.item))
    let { to, about, quote } = part(request, 'operator_reply') ?? {}
    if (typeof quote != 'string') return []
    if (typeof about == 'string') {
      marks[b.entity.eid] = {
        replyTo: { id: about, text: replyPreview(quote), entity: true },
      }
      return []
    }
    return typeof to == 'string' ? [{ b, to, quote }] : []
  })
  if (!written.length) return marks
  let byId = new Map(entries.map((b) => [b.entity.eid, b]))
  let missing = [...new Set(written.map(({ to }) => to))].filter((id) =>
    !byId.has(id)
  )
  if (missing.length) {
    for (
      let b of await g.get(missing, [
        'entry',
        'intake',
        'notice',
        'voice_call',
        'operator_call',
      ])
    ) {
      byId.set(b.entity.eid, b)
    }
  }
  for (let { b, to, quote } of written) {
    let target = byId.get(to)
    let call = calledOn(target)
    let own = !!target?.intake || !!call && !call.said
    let mark: ChatMark = {
      replyTo: { id: to, text: replyPreview(quote), own },
    }
    marks[b.entity.eid] = mark
    let entry = part(target, 'entry')
    let session = part(b, 'entry')?.session
    if (
      typeof entry?.seq == 'number' && (!session || session == entry.session)
    ) {
      mark.toSeq = entry.seq
    }
  }
  return marks
}

// A page can add older app messages to its newest window. Only a contiguous
// run back to an input (or a scheduled turn) establishes what an ask answers.
let inputBoundary = (b: Bundle) =>
  !!scheduledNotice(b) || !!b.intake && !b.system && !b.notice

let entryFields = [
  'entry',
  'intake',
  'content',
  'channel',
  'operator_channel',
  'voice_call',
  'operator_call',
  'system',
  'notice',
]

// The newest input or scheduled turn at or before `seq`. Two reads, not one
// `or`: the store gathers every match of an `or` before it sorts them, so
// asking for one line read a whole transcript's inputs, about 21,000 rows a
// call on a Builder (bug 39d70e26). Each of these stops at its first line, and
// the second looks only past the input the first found.
let inputBefore = async (
  read: Graph['read'],
  session: string,
  seq: number,
): Promise<Bundle | undefined> => {
  let newest = line`&.order=-entry.seq&.limit=1&.fields=${entryFields}`
  let [input] = await read(
    line`.entry.session=${session}&.entry.seq<=${seq}&.intake&!system&!notice${
      sub(newest)
    }`,
  )
  let from = Number(part(input, 'entry')?.seq ?? -1)
  if (from == seq) return input
  let [scheduled] = await read(
    line`.entry.session=${session}&.entry.seq<=${seq}&.entry.seq>${from}&(.channel.name=wake,subscription|.operator_channel.channel=wake,subscription)${
      sub(newest)
    }`,
  )
  return scheduled ?? input
}

let replyInputs = async (
  g: Pick<Graph, 'get'> & Partial<Pick<Graph, 'read'>>,
  byId: Map<string, Bundle>,
  sources: string[],
) => {
  let fill = async (ids: string[], fields: string[]) => {
    let missing = [...new Set(ids)].filter((id) => !byId.has(id))
    if (!missing.length) return
    for (let b of await g.get(missing, fields)) byId.set(b.entity.eid, b)
  }
  await fill(sources, ['ask'])
  let ends = [
    ...new Set(sources.flatMap((id) => {
      let through = part(byId.get(id), 'ask')?.through
      return typeof through == 'string' ? [through] : []
    })),
  ]
  await fill(ends, entryFields)
  let positions = new Map([...byId.values()].flatMap((b) => {
    let e = part(b, 'entry')
    return e?.session && typeof e.seq == 'number'
      ? [[`${e.session}:${e.seq}`, b] as const]
      : []
  }))
  let through = new Map<string, Bundle>()
  // The ends the held lines do not answer, by session.
  let open = new Map<string, { id: string; seq: number }[]>()
  for (let id of ends) {
    let { session, seq } = part(byId.get(id), 'entry') ?? {}
    if (typeof session != 'string' || typeof seq != 'number') continue
    let at = seq, b = positions.get(`${session}:${at}`)
    while (b && !inputBoundary(b)) b = positions.get(`${session}:${--at}`)
    if (b) through.set(id, b)
    else if (at > 0) {
      open.set(session, [...open.get(session) ?? [], { id, seq }])
    }
  }
  if (g.read) {
    let read = g.read.bind(g)
    await Promise.all([...open].map(async ([session, left]) => {
      // Newest end first. The input found answers every end from it up, so
      // the next read starts below it and no line is walked for each ask.
      left.sort((a, b) => b.seq - a.seq)
      while (left.length) {
        let last = await inputBefore(read, session, left[0].seq)
        if (!last) return
        let from = Number(part(last, 'entry')?.seq)
        while (left.length && left[0].seq >= from) {
          through.set(left.shift()!.id, last)
        }
      }
    }))
  }
  return (source: string) => {
    let end = part(byId.get(source), 'ask')?.through
    let input = typeof end == 'string' ? through.get(end) : undefined
    if (!input?.intake || scheduledNotice(input)) return
    byId.set(input.entity.eid, input)
    return input.entity.eid
  }
}

/** Message and reply labels for a bounded read of one conversation. */
export let chatMarks = async (
  g: Pick<Graph, 'get'> & Partial<Pick<Graph, 'read'>>,
  entries: Bundle[],
  apps?: ChatApps,
): Promise<Record<string, ChatMark>> => {
  let byId = new Map(entries.map((b) => [b.entity.eid, b]))
  let deliveries = entries.filter((b) => b.delivery && b.output)
  let childIds = [
    ...new Set(deliveries.flatMap((b) => {
      let child = part(b, 'delivery')?.child
      return b.operator_reply || typeof child != 'string' ? [] : [child]
    })),
  ]
  let children = new Map(
    (await g.get(childIds, ['fork'])).map((
      b,
    ) => [b.entity.eid, part(b, 'fork')?.request]),
  )
  let replies = new Map<string, string>()
  for (let b of deliveries) {
    let to = part(b, 'operator_reply')?.to ??
      children.get(String(part(b, 'delivery')?.child))
    if (typeof to == 'string') replies.set(b.entity.eid, to)
  }
  // A short request can be answered by the root itself. Its ask tells which
  // inputs had arrived when the answer started.
  // A step of the work (a call, a helper started by one) answers the same
  // inputs as the ask that made it.
  let working = besideCall(entries)
  let source = (b: Bundle) =>
    part(b, 'call')?.source ??
      (b.output && !b.notice && !b.reasoning ? part(b, 'output')?.source : null)
  let answers = await replyInputs(
    g,
    byId,
    entries.flatMap((b) => {
      let id = source(b)
      return typeof id == 'string' ? [id] : []
    }),
  )
  let work = new Map<string, string>()
  for (let b of entries) {
    let id = source(b)
    let to = typeof id == 'string' ? answers(id) : undefined
    if (to) (b.call || working(b) ? work : replies).set(b.entity.eid, to)
  }
  let outside = [...new Set(replies.values())].filter((id) => !byId.has(id))
  let originals = await g.get(outside, entryFields)
  for (let b of originals) byId.set(b.entity.eid, b)
  let inputs = [...byId.values()]
  let requests = await requestsOf(g, inputs, [...ASKED, 'doc'])
  let marks: Record<string, ChatMark> = {}
  for (let b of inputs) {
    let asked = requests.get(String(part(b, 'intake')?.item))
    let request = askedOf(asked)
    let call = calledOn(b)
    if (typeof call?.app == 'string') {
      marks[b.entity.eid] = { app: call.app }
      continue
    }
    if (!b.intake || b.system || b.notice || scheduledNotice(b)) continue
    let app = request?.channel == 'chat' || request?.channel == CONTENT_CHAT
      ? request.app
      : undefined
    let body = String(part(asked, 'doc')?.body ?? textOf(b))
    marks[b.entity.eid] = {
      ...typeof app == 'string' ? { app } : {},
      quote: replyPreview(transcribed(b, body, request?.channel)),
    }
  }
  for (let [reply, to] of replies) {
    let seq = part(byId.get(to), 'entry')?.seq
    if (marks[to]) {
      marks[reply] = {
        ...marks[to],
        to,
        ...typeof seq == 'number' ? { toSeq: seq } : {},
      }
    }
  }
  // A reply to the person's reply quotes their words, never the older quote.
  let personal = await personalMarks(g, entries, requests)
  for (let [id, mark] of Object.entries(personal)) {
    marks[id] = { ...marks[id], ...mark }
  }
  let messages = Object.values(marks)
  if (apps && messages.some((m) => m.app)) {
    let named = await apps()
    for (let mark of messages) {
      let app = mark.app ? named.get(mark.app) : undefined
      if (app?.title) mark.origin = app
    }
  }
  for (let [step, to] of work) {
    let app = marks[to]?.app
    if (app && !marks[step]) marks[step] = { app, work: true }
  }
  return marks
}

/** A direct chat fork reports progress to its root without asking it to speak. */
export let noteToRoot = async (
  g: Graph,
  child: string,
  parent: string,
  eid: string,
  body: string,
): Promise<boolean> => {
  let [fork] = await g.get([child], ['spawned', 'fork'])
  let input = part(fork, 'fork')?.request
  if (part(fork, 'spawned')?.parent != parent || typeof input != 'string') {
    return false
  }
  let [row] = await g.get([input], ['entry', 'intake'])
  if (!row || part(row, 'entry')?.session != parent) return false
  let request = await chatRequest(g, row)
  if (askedOf(request)?.threaded !== true) return false
  await appendEntry(g, parent, body, {
    eid,
    notice: true,
    from: `your session ${child}`,
  })
  return true
}
