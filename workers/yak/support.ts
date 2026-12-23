// A support thread: what somebody told yaks.app through `feedback`, kept as a
// conversation Shep answers in the same place (D-152906).
//
// The thread is one entity in the platform's store: conversation{} marks it,
// doc{title, body} holds the words that opened it, report{app, space, version,
// release, at} where they stood, and support{person, session, call} whose it
// is and the run it came from, as the caller's credential said. Every later
// message is a comment{target, reply_to} on it with its words in doc{body}. A
// message from the thread's side wears support{} too; one without it is the
// platform's answer, which may link the fix it names by an about edge. The
// fix is an entity in the box's graph, which this store cannot read, so the
// answer keeps beside the edge, at the fix's own eid, what a person reads of
// it as the box said it: commit{message} for a commit, whose eid is its sha,
// and doc{title} for anything else. An explicit outcome is
// completed{at, by, via} on the thread.
//
// Each message from the thread's side owes Shep a letter, written in
// the same batch as the words. A new thread's waits, unaddressed, for the title
// `support_title` writes (support-title.ts), which sends it. @yaks/mail's
// mail_post sends a letter once it is addressed, from the platform's own sender
// (config.ts), and marks it delivered only once the sender took it. So a mail
// outage leaves the letter waiting beside words that were never at risk. A
// thread or message said in a recorded tool call takes its eid from that call,
// and its letter from it, so the same call run again lands on the same rows and
// owes no second letter.
//
// The bundles are made here as values; `open`, `say` (and `adding`, a
// person's words with their letter), `answer` and `read` are the only doors
// to the store, and `opens` the one decision about who reads. The feedback
// tool and the thread's page (support-page.ts) both go through them, and
// each platform answer is carried to whoever the thread is for
// (support-reply.ts).
import { joined, line, sub } from '@yaks/query'
import { forApp } from '@yaks/feedback/routing'
import type { Capture, Page } from '@yaks/feedback/page'
import { type Bundle, mint, minted } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { link as linked } from '@yaks/edge'
import { KERNEL, type Meta } from '@yaks/platform/meta'
import { FEEDBACK, NOREPLY, OWNER, toPlatform } from './mail-config.ts'
import { subjects } from '@yaks/mail'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { isFleetAddress } from '@yaks/platform/bots'
import { REPO } from '@yaks/platform/names'
import { SHORT } from '@yaks/id'
import { type Directory, url } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { admin } from './tool.ts'
import { caught } from '@yaks/workerd/defects'
import { VERSION } from '@yaks/platform/running'

/** Where a thread is read in a browser: `link`. */
export let SUPPORT = '/support'

/** What was said, by whom and from where: the caller's credential, never
 * anything they typed, fills `person`, `session`, `call` and `agent`. */
export type Said = {
  words: string
  person?: string | null
  session?: string | null
  call?: string | null
  /** the connector client it was said through, by the name it gave at
   * connect: whose next tool result carries the platform's answers */
  agent?: string | null
  recipient?: string
}

/** Where they stood when they opened a thread. */
export type Standing = {
  capture?: Capture
  space?: string | null
  app?: string | null
  version?: number | null
  release: string
  yak?: string
  /** the tracker fault the thread is about, where a report filed one */
  fault?: string
  at: string
}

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
 * nothing kept of it has no title, and is said by its id. */
export type Fix = { eid: string; title: string | null; href: string | null }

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

/** The letter a message owes Shep: its subject and the lines under the
 * words. Every one goes to the feedback address (mail-config.ts
 * `FEEDBACK`), which only the box reads and hands to Shep's own session:
 * a person's, a test account's (@yaks/platform/bots) and the platform
 * owner's alike, so the fleet's own checks travel the same way and reach
 * no person's inbox. */
export type Letter = { subject: string; lines: string[] }

export let appAddress = (space: Pick<Space, 'slug'>, app: Pick<App, 'slug'>) =>
  `${space.slug}/${app.slug}`

export let appLines = (
  space: Space,
  app: App,
  version: number | null,
  env: Host,
): string[] => [
  `app ${appAddress(space, app)}${version ? ` v${version}` : ''}`,
  url(space, app, env),
]

export let reportedApp = async (
  dir: Pick<Directory, 'appAt'>,
  eid: string,
): Promise<Awaited<ReturnType<Directory['appAt']>>> => {
  try {
    return await dir.appAt(eid)
  } catch (error) {
    caught(error, { request: 'resolve support app' })
    return null
  }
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

let derived = (kind: string, of: string) =>
  derivedEid(JSON.stringify([`support-${kind}`, of]))

/// title('The board scrolls sideways.\nAnd more.') -> 'The board scrolls sideways.'
/// title('word '.repeat(30)).endsWith('word…') -> true
/** A thread's title until a summary of it is written, and where none could be
 * (support-title.ts): its first sentence, cut between words. */
export let title = (words: string) => {
  let line = words.trim().split(/\n|(?<=[.!?])\s/)[0]
  if (line.length <= 80) return line
  return line.slice(0, 80).replace(/\s+\S*$/, '').replace(/[\s,;:–—-]+$/, '') +
    '…'
}

/** Where a person reads a thread. */
export let link = (env: Host, thread: string) =>
  hostUrl(env, `${SUPPORT}/${thread}`)

let supportOf = (said: Said) => ({
  person: said.person ?? null,
  session: said.session ?? null,
  call: said.call ?? null,
  agent: said.agent ?? null,
  ...said.recipient ? { recipient: said.recipient } : {},
})

/** The letter owed for `about`, a thread or a message in one. */
export let letterEid = (about: string) => derived('letter', about)

let subjectOf = (title: string) => `feedback: ${title}`

// The letter a message owes, its eid following the message's, ending with
// the thread and how any agent working it answers there. Both are code, so
// the letter keeps the thread's whole eid (@yaks/mail md.ts): the box that
// reads it holds no platform row a shorter id could name.
let letterRows = (
  thread: string,
  about: string,
  words: string,
  letter: Letter,
): Bundle[] => {
  let lines = [
    ...letter.lines,
    `thread \`${thread}\``,
    'Answer in this thread first. Give a direct answer if you have one, or say in one line what you will check before you start investigating. Then post progress as it matters. When fixed, explain the change and link the fix with --fix and --complete.',
    `answer: \`yak admin support ${thread} '<reply>'\` from a shell (once fixed, add \`--fix <task or commit> --complete\`), or \`admin_support(thread: '${thread}', text: '<reply>')\` where you hold that tool`,
  ]
  return toPlatform(FEEDBACK, letterEid(about), {
    subject: letter.subject,
    body: `${words.trim()}\n\n—\n${lines.join('\n')}`,
    about,
  })
}

/** The rows that open a thread under its first sentence, and the letter it
 * owes unless `lines`, what the letter says under the words, is null. The
 * letter is addressed to nobody until `sending` gives it its subject. */
export let opening = (
  said: Said,
  where: Standing,
  lines: string[] | null,
): Bundle[] => {
  let eid = where.capture?.eid ??
    (said.call ? derived('thread', said.call) : mint())
  let named = title(said.words)
  let thread: Bundle = {
    entity: { eid },
    conversation: {},
    ...where.capture ? { feedback_page: where.capture.page } : {},
    doc: { title: named, body: said.words },
    report: {
      app: where.app ?? null,
      space: where.space ?? null,
      version: where.version ?? null,
      release: where.release,
      ...where.yak ? { yak: where.yak } : {},
      ...where.fault ? { fault: where.fault } : {},
      at: where.at,
    },
    support: supportOf(said),
  }
  return [
    thread,
    ...lines && !(where.capture && where.app)
      ? letterRows(eid, eid, said.words, { subject: subjectOf(named), lines })
        .map(({ deliver: _, ...row }): Bundle => row)
      : [],
  ]
}

/** The rows that title a thread and send the letter it owes under that
 * title. */
export let sending = (thread: string, title: string): Bundle[] => {
  let [, { entity, deliver }] = toPlatform(FEEDBACK, letterEid(thread), {
    subject: '',
    body: '',
  })
  return [
    { entity: { eid: thread }, doc: { title } },
    { entity, doc: { title: subjectOf(title) }, deliver },
  ]
}

/** The rows that add a message from the thread's side, and its letter. The
 * message reopens a thread the platform completed: whoever writes again is
 * not done, so it waits for Shep again (`waiting`, T-153274). */
export let saying = (
  thread: string,
  said: Said,
  letter: Letter | null,
): Bundle[] => {
  let eid = said.call ? derived('message', said.call) : mint()
  return [
    {
      entity: { eid },
      comment: { target: thread },
      doc: { body: said.words },
      support: supportOf(said),
    },
    { entity: { eid: thread }, completed: null },
    ...letter ? letterRows(thread, eid, said.words, letter) : [],
  ]
}

/** The fix an answer links, as the box's graph holds it: a commit's whole
 * message, or any other entity's title. */
export type Fixing = {
  eid: string
  message?: string | null
  title?: string | null
}

/** What the platform answers: its words, the message it answers, the fix it
 * names and whether the thread is done. */
export type Answer = {
  words?: string
  reply_to?: string | null
  fix?: Fixing | null
  complete?: boolean
}

/// subject('T-1 Wrap the board\n\nAnd why.') -> 'T-1 Wrap the board'
/** A commit's title: the first line of its message. */
export let subject = (message: string) => message.trim().split('\n')[0]

/** A fix as a person reads it, out of its row in this store, if one is
 * kept. A task made of a letter is titled with the letter's subject, which
 * says nothing of what changed, so it has no title here. */
export let fixOf = (eid: string, row: Bundle = { entity: { eid } }): Fix => {
  let message = str(comp(row, 'commit').message)
  let title = message != null ? subject(message) : str(comp(row, 'doc').title)
  return {
    eid,
    title: title?.startsWith('Letter from ') ? null : title,
    href: row.commit ? `${REPO}/commit/${eid}` : null,
  }
}

/// named({ eid: 'f', title: 'Wrap', href: null }) -> 'Wrap'
/// named({ eid: 'f', title: null, href: null }) -> 'f'
/** A fix in words: its title, or its id where nothing is kept of it. */
export let named = (f: Fix) => f.title ?? f.eid

/** A fix in words with where it is read, for a reader with no links. */
export let spelled = (f: Fix) => f.href ? `${named(f)} (${f.href})` : named(f)

/** The rows of the platform's answer, `eid` the message's: a message
 * without support{}, an about edge from it to the fix, and the thread's
 * completed mark. Words or a fix make a message; completing alone does not. */
export let answering = (
  thread: string,
  a: Answer,
  eid: string = mint(),
): Bundle[] => {
  let words = a.words?.trim() ?? '', fix = a.fix
  let kept: Bundle | undefined = !fix
    ? undefined
    : fix.message
    ? { entity: { eid: fix.eid }, commit: { message: fix.message } }
    : fix.title
    ? { entity: { eid: fix.eid }, doc: { title: fix.title } }
    : undefined
  return [
    ...words || fix
      ? [{
        entity: { eid },
        comment: { target: thread, reply_to: a.reply_to ?? null },
        doc: { body: words || 'Fixed.' },
      }]
      : [],
    ...fix ? [linked(eid, 'about', fix.eid)] : [],
    ...kept ? [kept] : [],
    ...a.complete ? [{ entity: { eid: thread }, completed: {} }] : [],
  ]
}

// Answers once written for a fix alone repeated that fix's letter subject.
let plain = (words: string) =>
  words.startsWith('Fixed: Letter from ') ? 'Fixed.' : words

/** A thread and its messages as rows read them, with the about edges from
 * its messages and the rows kept of their fixes. */
export let threadOf = (
  row: Bundle,
  messages: Bundle[],
  edges: Bundle[],
  kept: Bundle[] = [],
): Thread => {
  let doc = comp(row, 'doc'), report = comp(row, 'report')
  let support = comp(row, 'support'), done = row.completed as Row | undefined
  let fixes = (eid: string) =>
    edges.filter((e) => ref(comp(e, 'edge').from) == eid)
      .flatMap((e) => ref(comp(e, 'edge').to) ?? [])
      .map((to) => fixOf(to, kept.find((k) => k.entity.eid == to)))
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

/** Who asks to read a thread: the person their credential names (empty
 * signed out), the one space a narrowed credential opens, and the
 * directory's answers about them. */
export type Asking = {
  person: string
  narrowed?: string | null
  member: (space: string, owner: boolean) => Promise<boolean>
  admin: () => Promise<boolean>
}

/**
 * Whether a thread opens to this caller: the person it is theirs, a member of
 * the space it was said in today (only its owner for page captures), or the platform's admin; never anybody
 * signed out, and a credential narrowed to one space reaches only that
 * space's threads, admin or not.
 */
export let opens = async (t: Thread, a: Asking): Promise<boolean> => {
  if (!a.person) return false
  if (a.narrowed && a.narrowed != t.space) return false
  if (t.person && t.person == a.person) return true
  if (t.space && await a.member(t.space, !!t.page)) return true
  return await a.admin()
}

let THREAD =
  line`.conversation&.report&?doc&?support&?feedback_page&?completed&?created`

// The eid a thread id names: itself, or the one thread whose eid a handle
// starts (@yaks/id `short`); null for anything else, which never reaches a
// query. Threads are few, so a handle is matched over their eids.
let whole = async (
  store: Pick<Meta, 'query'>,
  id: string,
): Promise<string | null> => {
  if (minted(id)) return id
  if (!SHORT.test(id)) return null
  let start = id.slice(1).toLowerCase()
  let hits = (await store.query(line`${sub(THREAD)}&.fields=entity.eid`))
    .map((r) => r.entity.eid)
    .filter((e) => e.replaceAll('-', '').startsWith(start))
  return hits.length == 1 ? hits[0] : null
}

/** A thread by its eid, or by the handle (`#` and the start of its eid) a
 * graph shows it as, which is how the letter's own answer line reads on the
 * box; null where there is none. */
export let read = async (
  store: Pick<Meta, 'query'>,
  id: string,
): Promise<Thread | null> => {
  let eid = await whole(store, id)
  if (!eid) return null
  let [row] = await store.query(line`.entity.eid=${eid}&${sub(THREAD)}`)
  if (!row) return null
  let messages = await store.query(
    line`.comment.target=${eid}&?doc&?support&?created&.order=created.at`,
  )
  let edges = messages.length
    ? await store.query(
      line`.about&.edge.from=${messages.map((m) => m.entity.eid)}`,
    )
    : []
  let to = [...new Set(edges.flatMap((e) => ref(comp(e, 'edge').to) ?? []))]
  let kept = to.length
    ? await store.query(line`.entity.eid=${to}&?commit&?doc`)
    : []
  return threadOf(row, messages, edges, kept)
}

/** What a list of threads is narrowed to: those not yet completed, those
 * whose words contain `words`, those `person` opened. */
export type Listing = {
  open?: boolean
  words?: string | null
  person?: string | null
  limit?: number
}

/** The threads, newest first, each whole, so its outcome and the fix it was
 * answered with show beside it. */
export let listed = async (
  store: Meta,
  { open, words, person, limit = 20 }: Listing = {},
): Promise<Thread[]> => {
  let rows = await store.query(
    line`${
      sub(joined([
        THREAD,
        ...open ? [line`!completed`] : [],
        ...words ? [line`.doc.body~=${words}`] : [],
        ...person ? [line`.support.person=${person}`] : [],
      ], '&'))
    }&.order=-created.at&.limit=${limit}&.fields=entity.eid`,
  )
  let all = await Promise.all(rows.map((r) => read(store, r.entity.eid)))
  return all.filter((t): t is Thread => !!t)
}

// The batch written as the platform about its own words: support{} is
// server-owned, so only this door writes it.
let write = (store: Meta, rows: Bundle[], headers: Record<string, string>) =>
  store.apply(rows, { ...headers, ...KERNEL })

/** Open a thread; its eid. `headers` vouch for the writer. A call run again
 * finds the thread it opened, titled since, and leaves it as it is. */
export let open = async (
  store: Meta,
  said: Said,
  where: Standing,
  lines: string[] | null,
  headers: Record<string, string>,
): Promise<string> => {
  let rows = opening(said, where, lines)
  let { eid } = rows[0].entity
  if (said.call && await read(store, eid)) return eid
  await write(store, rows, headers)
  return eid
}

/** Add a message from the thread's side; its eid. */
export let say = async (
  store: Meta,
  thread: string,
  said: Said,
  letter: Letter | null,
  headers: Record<string, string>,
): Promise<string> => {
  let rows = saying(thread, said, letter)
  await write(store, rows, headers)
  return rows[0].entity.eid
}

/** Write the platform's answer; the new message's eid, if it wrote one. */
export let answer = async (
  store: Meta,
  thread: string,
  a: Answer,
  headers: Record<string, string>,
): Promise<string | null> => {
  let rows = answering(thread, a)
  if (rows.length) await write(store, rows, headers)
  return rows[0]?.comment ? rows[0].entity.eid : null
}

/** A thread as words: what opened it, each message after it, and how it
 * stands. `me` is the person reading, whose own words read as theirs; the
 * platform reads every message's id, which its answer names in reply_to. */
export let transcript = (
  t: Thread,
  me?: string | null,
  ids = false,
): string => {
  let who = (m: { from: string; person: string | null }) =>
    m.from == 'platform'
      ? forApp(t) ? 'App support' : 'yaks.app'
      : m.person && m.person == me
      ? 'you'
      : 'they'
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

/** A thread as data, as a tool's value carries it. */
export let valueOf = (t: Thread, env: Host) => ({
  thread: t.eid,
  link: link(env, t.eid),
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
 * (support-reply.ts), or a connector, beside its next tool result. No person
 * reads these words. */
export let noted = (t: Thread, m: Message | undefined, env: Host): string =>
  [
    m
      ? `${
        forApp(t) ? 'App support answered' : 'Shep answered for yaks.app'
      } in the support thread “${t.title}” (thread ${t.eid}): ${m.words}`
      : `Shep marked the support thread “${t.title}” (thread ${t.eid}) completed.`,
    ...m?.fixes.length ? [`Fix: ${m.fixes.map(spelled).join(', ')}.`] : [],
    ...m ? [t.completed ? 'It is marked completed.' : 'It is still open.'] : [],
    `Read the whole thread with feedback(thread: '${t.eid}'), or at ${
      link(env, t.eid)
    }.`,
  ].join(' ')

/** The platform's answer `m` (none: the thread was only marked completed),
 * or the completion `eid` names, as a letter to Shep for a thread its
 * owner opened (mail-config.ts `OWNER`): his signal reaches Shep even
 * when another session answers and closes the thread. Derived from `eid`, so
 * carrying it again writes the same letter. */
export let relayed = (
  env: Host,
  t: Thread,
  m: Message | undefined,
  eid: string,
): Bundle[] =>
  toPlatform(OWNER, derived('relayed', eid), {
    subject: `${m ? 'answered' : 'completed'}: ${t.title}`,
    body: `${noted(t, m, env)}\n\n—\nthread \`${t.eid}\`\n` +
      `read: \`yak admin support ${t.eid}\``,
    about: eid,
    reply: NOREPLY,
  })

/** Who asks to read a thread, as a door that holds the directory asks it:
 * `person` signed in, narrowed to one space or none. */
export let asking = (
  dir: Directory,
  person: string,
  narrowed: string | null = null,
): Asking => ({
  person,
  narrowed,
  member: async (space, owner) => {
    let at = await dir.at(space)
    let role = at && await dir.role(at, person)
    return owner ? role == 'owner' : !!role
  },
  admin: () => admin({ dir, person }),
})

/** What `person` has added to threads this hour, out of the store itself.
 * A store that cannot answer counts nothing: a limit is never the reason
 * words are lost. */
export let lately = async (store: Meta, person: string): Promise<number> => {
  try {
    return (await store.query(
      line`.comment&.support.person=${person}&.created.at>=1-hour-ago`,
    )).length
  } catch (e) {
    caught(e, { request: 'support lately' })
    return 0
  }
}

/** Who said it, on the letter. Nobody signed in is said plainly, so a
 * reader knows there is no address to answer. */
export let signer = async (
  dir: Pick<Directory, 'nameAt' | 'emailAt'>,
  person: string | null | undefined,
) => {
  let by = person ? await dir.nameAt(person) : null
  let email = person ? await dir.emailAt(person) : null
  return {
    email,
    from: person
      ? `${by ?? 'someone'}${email ? ` <${email}>` : ''}`
      : 'someone, signed out',
  }
}

/** Whether `person` is the platform's owner: an owner of its meta space
 * (tool.ts `admin`) who is a person, not the fleet's own admin account. */
export let owns = async (
  dir: Pick<Directory, 'platform' | 'sitting'>,
  person: string | null | undefined,
  email: string | null,
) =>
  !!person && !!email && !isFleetAddress(email) &&
  await admin({ dir, person })

/** Add a person's words to a thread, as the feedback tool and the thread's
 * page both do, with the letter Shep is owed; the message's eid. */
export let adding = async (
  store: Meta,
  env: Host,
  dir: Pick<Directory, 'nameAt' | 'emailAt' | 'platform' | 'sitting' | 'appAt'>,
  t: Thread,
  said: Said,
  headers: Record<string, string>,
): Promise<string> => {
  if (forApp(t)) return await say(store, t.eid, said, null, headers)
  let [me, target] = await Promise.all([
    signer(dir, said.person),
    t.app ? reportedApp(dir, t.app) : null,
  ])
  return await say(
    store,
    t.eid,
    said,
    {
      subject: subjectOf(t.title),
      lines: [
        me.from,
        ...target
          ? appLines(target.space, target.app, t.version, env)
          : t.app
          ? [`app ${t.app}`]
          : [],
        `yaks.app ${VERSION} · ${new Date().toISOString()}`,
        // What the thread was opened about, so this message joins the work
        // on it and its holder hears (@yaks/mail `subjects`).
        ...subjects(t.words).map((eid) => `About: ${eid}`),
      ],
    },
    headers,
  )
}
