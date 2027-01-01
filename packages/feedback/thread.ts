/** A support thread as its rows say it, and as words and data for whoever
 * reads it. The host reads the rows and decides who may. @module */
import type { Bundle } from '@yaks/graph'
import type { Page } from './page.ts'
import { forApp } from './routing.ts'

/** One message in a thread. `from` says which side wrote it. */
export type Message = {
  eid: string
  words: string
  from: 'person' | 'platform'
  by: string | null
  via: string | null
  at: string | null
  reply_to: string | null
  person: string | null
  session: string | null
  call: string | null
  fixes: Fix[]
}

/** A fix one answer links, as a person reads it: its title, and the page of
 * the commit in the public repository where it is a commit. A fix linked with
 * nothing kept of it has no title, and is said by its id. `where` says how far
 * its code has got, once it was looked up ({@link placed}). */
export type Fix = {
  eid: string
  title: string | null
  href: string | null
  where?: string
}

/** Whether a commit is on main and in what is live now; null where that could
 * not be read. */
export type Place = { main: boolean | null; live: boolean | null }

/** A thread as read: its opening words and context, every message after them
 * oldest first, and its outcome. */
export type Thread = {
  page?: Page
  eid: string
  title: string
  words: string
  person: string | null
  session: string | null
  call: string | null
  agent: string | null
  recipient?: string
  space: string | null
  app: string | null
  version: number | null
  release: string | null
  yak: string | null
  fault?: string
  at: string | null
  completed: { at: string | null; by: string | null } | null
  messages: Message[]
}

type Row = Record<string, unknown>

// A reference as a store answers it: its eid, or an object naming one.
let ref = (v: unknown): string | null =>
  typeof v == 'string'
    ? v
    : v && typeof v == 'object' && typeof (v as Row).eid == 'string'
    ? (v as Row).eid as string
    : null
let comp = (b: Bundle, name: string): Row => (b[name] ?? {}) as Row
let str = (v: unknown) => typeof v == 'string' ? v : null

/// subject('T-1 Wrap the board\n\nAnd why.') -> 'T-1 Wrap the board'
/** A commit's title: the first line of its message. */
export let subject = (message: string): string => message.trim().split('\n')[0]

/** A fix as a person reads it, out of its row in this store, if one is
 * kept. A task made of a letter is titled with the letter's subject, which
 * says nothing of what changed, so it has no title here. A commit links into
 * `repo`, the repository's public address. */
export let fixOf = (
  eid: string,
  row: Bundle = { entity: { eid } },
  repo = '',
): Fix => {
  let message = str(comp(row, 'commit').message)
  let title = message != null ? subject(message) : str(comp(row, 'doc').title)
  return {
    eid,
    title: title?.startsWith('Letter from ') ? null : title,
    href: (row.commit || /^[0-9a-f]{40}$/.test(eid)) && repo
      ? `${repo}/commit/${eid}`
      : null,
  }
}

/// named({ eid: 'f', title: 'Wrap', href: null }) -> 'Wrap'
/// named({ eid: 'f', title: null, href: null }) -> 'f'
/** A fix in words: its title, or its id where nothing is kept of it. */
export let named = (f: Fix): string => f.title ?? f.eid

/// placeSaid({ main: true, live: true }) -> 'on main, live now'
/// placeSaid({ main: true, live: false }) -> 'on main, not live'
/// placeSaid({ main: false, live: false }) -> 'not on main, not live'
/** Whether main and the live release contain a commit, in words. */
export let placeSaid = ({ main, live }: Place): string =>
  `${
    main == null ? 'main status unavailable' : main ? 'on main' : 'not on main'
  }, ${
    live == null ? 'live status unavailable' : live ? 'live now' : 'not live'
  }`

/** The thread with each fix that is a commit saying where it has got to, as
 * `placeOf` finds it now. Nothing of it is kept, so a thread never repeats
 * what was true when it was answered. A commit main has never had is not
 * linked: its page may not exist. */
export let placed = async (
  t: Thread,
  placeOf: (shas: string[]) => Promise<Map<string, Place>>,
): Promise<Thread> => {
  let shas = [
    ...new Set(t.messages.flatMap((m) => m.fixes.map((f) => f.eid))),
  ].filter((eid) => /^[0-9a-f]{40}$/.test(eid))
  if (!shas.length) return t
  let places = await placeOf(shas)
  let at = (f: Fix): Fix => {
    let place = places.get(f.eid)
    return !place ? f : {
      ...f,
      href: place.main || place.live ? f.href : null,
      where: placeSaid(place),
    }
  }
  return {
    ...t,
    messages: t.messages.map((m) => ({ ...m, fixes: m.fixes.map(at) })),
  }
}

/** A fix in words with where it is read and where it has got to, for a reader
 * with no links. */
export let spelled = (f: Fix): string =>
  (f.href ? `${named(f)} (${f.href})` : named(f)) +
  (f.where ? `: ${f.where}` : '')

// Answers once written for a fix alone repeated that fix's letter subject.
let plain = (words: string) =>
  words.startsWith('Fixed: Letter from ') ? 'Fixed.' : words

/** A thread and its messages as rows read them, with the about edges from
 * its messages, the rows kept of their fixes and the repository (`repo`) a
 * fix's commit links into. */
export let threadOf = (
  row: Bundle,
  messages: Bundle[],
  edges: Bundle[],
  kept: Bundle[] = [],
  repo = '',
): Thread => {
  let doc = comp(row, 'doc'), report = comp(row, 'report')
  let support = comp(row, 'support'), done = row.completed as Row | undefined
  let fixes = (eid: string) =>
    edges.filter((e) => ref(comp(e, 'edge').from) == eid)
      .flatMap((e) => ref(comp(e, 'edge').to) ?? [])
      .map((to) => fixOf(to, kept.find((k) => k.entity.eid == to), repo))
  return {
    eid: row.entity.eid,
    ...row.feedback_page ? { page: row.feedback_page as Page } : {},
    title: str(doc.title) ?? '',
    words: str(doc.body) ?? '',
    person: ref(support.person),
    session: ref(support.session),
    call: ref(support.call),
    agent: str(support.agent),
    ...typeof support.recipient == 'string'
      ? { recipient: support.recipient }
      : {},
    space: ref(report.space),
    app: ref(report.app),
    version: typeof report.version == 'number' ? report.version : null,
    release: str(report.release),
    yak: str(report.yak),
    ...typeof report.fault == 'string' ? { fault: report.fault } : {},
    at: str(report.at),
    completed: done ? { at: str(done.at), by: ref(done.by) } : null,
    messages: messages.map((m) => {
      let said = m.support as Row | undefined
      return {
        eid: m.entity.eid,
        words: plain(str(comp(m, 'doc').body) ?? ''),
        from: said ? 'person' : 'platform',
        by: ref(comp(m, 'created').by),
        via: ref(comp(m, 'created').via),
        at: str(comp(m, 'created').at),
        reply_to: ref(comp(m, 'comment').reply_to),
        person: ref(said?.person),
        session: ref(said?.session),
        call: ref(said?.call),
        fixes: fixes(m.entity.eid),
      }
    }),
  }
}

/// messageIn({ messages: [{ eid: 'da998311-c6aa-8000-8000-000000000001' }] }, '#da998311c6')?.eid -> 'da998311-c6aa-8000-8000-000000000001'
/// messageIn({ messages: [{ eid: 'da998311-c6aa-8000-8000-000000000001' }] }, 'da998311c6')?.eid -> 'da998311-c6aa-8000-8000-000000000001'
/// messageIn({ messages: [{ eid: 'da998311-c6aa-8000-8000-000000000001' }] }, '#ffffffffff') -> undefined
/** The one message `id` names: its eid, or the handle a thread's reader sees
 * it under, with or without the `#`. */
export let messageIn = <M extends { eid: string }>(
  t: { messages: M[] },
  id: string,
): M | undefined => {
  let whole = t.messages.find((m) => m.eid == id)
  let start = id.replace(/^#/, '').replaceAll('-', '').toLowerCase()
  if (whole || !/^[0-9a-f]{6,}$/.test(start)) return whole
  let hits = t.messages.filter((m) =>
    m.eid.replaceAll('-', '').startsWith(start)
  )
  return hits.length == 1 ? hits[0] : undefined
}

/** Whether an agent opened this thread, an Operator or a connector, so its
 * answers go to that agent. What a person sent from a page is their own. */
export let byAgent = (
  t: Pick<Thread, 'page' | 'agent' | 'recipient'>,
): boolean => !t.page && !!(t.agent || t.recipient)

/** Who answers a thread. */
export let team = (t: Thread): string => forApp(t) ? 'App support' : 'yaks.app'

/** How a thread stands, in a sentence. */
export let standing = (t: Thread): string =>
  t.completed
    ? `${team(t)} closed the support request.`
    : t.messages.some((m) => m.from == 'platform')
    ? `${team(t)} replied. The support request is still open.`
    : `Waiting for an answer from ${team(t)}.`

/** A thread as words: what opened it, each message after it, and how it
 * stands. `me` is the person reading, whose own words read as theirs; the
 * platform reads every message's id, which its answer names in reply_to. */
export let transcript = (
  t: Thread,
  me?: string | null,
  ids = false,
): string => {
  let who = (m: { from: string; person: string | null }) =>
    m.from == 'platform' ? team(t) : m.person && m.person == me ? 'you' : 'they'
  let when = (at: string | null) => at ? ` (${at})` : ''
  let id = (eid: string) => ids ? ` [${eid}]` : ''
  return [
    `Thread ${t.eid}: ${t.title}`,
    `${who({ from: 'person', person: t.person })}${when(t.at)}: ${t.words}`,
    ...t.messages.map((m) =>
      `${who(m)}${when(m.at)}${id(m.eid)}: ${m.words}` +
      (m.fixes.length
        ? `\n  fix: ${
          m.fixes.map((f) => ids ? `${spelled(f)} [${f.eid}]` : spelled(f))
            .join(', ')
        }`
        : '')
    ),
    t.completed
      ? `Completed${when(t.completed.at)}.`
      : t.messages.some((m) => m.from == 'platform')
      ? 'Open: answered, not yet completed.'
      : 'Open: not answered yet.',
  ].join('\n\n')
}

/** Where a thread came from, as the platform reads it: whose, which space
 * and app at which versions, and the run and call it was said in. */
export let context = (t: Thread, address?: string): string =>
  [
    ['person', t.person ?? 'signed out'],
    ['space', t.space],
    ['app', t.app && `${address ?? t.app}${t.version ? ` v${t.version}` : ''}`],
    ['release', t.release],
    ['yak', t.yak],
    ['session', t.session],
    ['agent', t.agent],
    ['call', t.call],
  ].flatMap(([k, v]) => v ? [`${k} ${v}`] : []).join(' · ')

/** A thread as a tool's value. */
export type Value = {
  thread: string
  link: string
  title: string
  words: string
  at: string | null
  completed: Thread['completed']
  messages: {
    message: string
    from: Message['from']
    words: string
    at: string | null
    reply_to: string | null
    fixes: string[]
  }[]
}

/** A thread as data, as a tool's value carries it; `link` is where it is
 * read. */
export let valueOf = (t: Thread, link: string): Value => ({
  thread: t.eid,
  link,
  title: t.title,
  words: t.words,
  at: t.at,
  completed: t.completed,
  messages: t.messages.map((m) => ({
    message: m.eid,
    from: m.from,
    words: m.words,
    at: m.at,
    reply_to: m.reply_to,
    fixes: m.fixes.map((f) => f.eid),
  })),
})

/** The platform's answer `m` (none: the thread was only marked completed),
 * as the agent the thread came from hears it: its Operator
 * or a connector, beside its next tool result. No person
 * reads these words. */
export let noted = (t: Thread, m: Message | undefined, link: string): string =>
  [
    m
      ? `${
        forApp(t) ? 'App support answered' : 'Shep answered for yaks.app'
      } in the support thread “${t.title}” (thread ${t.eid}): ${m.words}`
      : `Shep marked the support thread “${t.title}” (thread ${t.eid}) completed.`,
    ...m?.fixes.length ? [`Fix: ${m.fixes.map(spelled).join(', ')}.`] : [],
    ...m ? [t.completed ? 'It is marked completed.' : 'It is still open.'] : [],
    `Read the whole thread with feedback(thread: '${t.eid}'), or at ${link}.`,
  ].join(' ')
