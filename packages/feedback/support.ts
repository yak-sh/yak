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
// the host's `support_title` writes, which sends it. @yaks/mail's
// mail_post sends a letter once it is addressed, from the platform's own sender,
// and marks it delivered only once the sender took it. So a mail
// outage leaves the letter waiting beside words that were never at risk. A
// thread or message said in a recorded tool call takes its eid from that call,
// and its letter from it, so the same call run again lands on the same rows and
// owes no second letter.
//
// The bundles are made here as values; `open`, `say` (and `adding`, a
// person's words with their letter), `answer` and `read` are the only doors
// to the store, and `opens` the one decision about who reads. The feedback
// tool and the thread's page both go through them, and the host carries each
// platform answer to whoever the thread is for (`carry`).
import { joined, line, sub } from '@yaks/query'
import { forApp } from './routing.ts'
import type { Capture } from './page.ts'
import {
  byAgent,
  type Message,
  noted,
  type Thread,
  threadOf,
  transcript,
} from './thread.ts'
import { type Bundle, type Comp, mint, minted } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale, token } from '@yaks/graph/guard'
import { reviewing, seal, seen } from '@yaks/mail/sent'
import { link as linked } from '@yaks/edge'
import {
  FEEDBACK,
  NOREPLY,
  OWNER,
  toPlatform,
} from '@yaks/mail/platform-letter'
import { subjects } from '@yaks/mail'
import { appUrl, type Host, url as hostUrl } from '@yaks/platform/host'
import { isFleetAddress } from '@yaks/platform/bots'
import { KERNEL, REPO } from '@yaks/platform/names'
import { hexOf, SHORT } from '@yaks/id'
import type { App, Meta, Role, Space } from '@yaks/platform/directory-types'
import { caught } from '@yaks/workerd/defects'

/** What support asks of the host's directory. */
export type Directory = {
  at: (space: string) => Promise<Space | null>
  appAt: (app: string) => Promise<{ space: Space; app: App } | null>
  role: (space: Space, person: string) => Promise<Role | null>
  nameAt: (person: string) => Promise<string | null>
  emailAt: (person: string) => Promise<string | null>
}

/** Where a thread is read in a browser: `link`. */
export let SUPPORT: string = '/support'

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

/** The letter a message owes Shep: its subject and the lines under the
 * words. Every one goes to the feedback address (@yaks/mail/platform-letter
 * `FEEDBACK`), which only the box reads and hands to Shep's own session:
 * a person's, a test account's (@yaks/platform/bots) and the platform
 * owner's alike, so the fleet's own checks travel the same way and reach
 * no person's inbox. */
export type Letter = { subject: string; lines: string[] }

export let appAddress = (
  space: Pick<Space, 'slug'>,
  app: Pick<App, 'slug'>,
): string => `${space.slug}/${app.slug}`

export let appLines = (
  space: Space,
  app: App,
  version: number | null,
  env: Host,
): string[] => [
  `app ${appAddress(space, app)}${version ? ` v${version}` : ''}`,
  appUrl(space, app, env),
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

let derived = (kind: string, of: string) =>
  derivedEid(JSON.stringify([`support-${kind}`, of]))

/// title('The board scrolls sideways.\nAnd more.') -> 'The board scrolls sideways.'
/// title('word '.repeat(30)).endsWith('word…') -> true
/** A thread's title until a summary of it is written, and where none could be
 * (support-title.ts): its first sentence, cut between words. */
export let title = (words: string): string => {
  let line = words.trim().split(/\n|(?<=[.!?])\s/)[0]
  if (line.length <= 80) return line
  return line.slice(0, 80).replace(/\s+\S*$/, '').replace(/[\s,;:–—-]+$/, '') +
    '…'
}

/** Where a person reads a thread. */
export let link = (env: Host, thread: string): string =>
  hostUrl(env, `${SUPPORT}/${thread}`)

let supportOf = (said: Said) => ({
  person: said.person ?? null,
  session: said.session ?? null,
  call: said.call ?? null,
  agent: said.agent ?? null,
  ...said.recipient ? { recipient: said.recipient } : {},
})

/** The letter owed for `about`, a thread or a message in one. */
export let letterEid = (about: string): string => derived('letter', about)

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
    'Answer in this thread first. Give a direct answer if you have one, or say in one line what you will check before you start investigating. Then post progress as it matters. When fixed, explain the change and link its commit with --fix and --complete: the thread itself says beside it whether that commit is on main and live.',
    `answer: \`yak admin support ${thread} '<reply>'\` from a shell (once fixed, add \`--fix <commit> --complete\`), or \`admin_support(thread: '${thread}', text: '<reply>')\` where you hold that tool`,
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
  let start = hexOf(id)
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
  let to = [
    ...new Set(
      edges.flatMap((e) => (e.edge as { to?: string } | undefined)?.to ?? []),
    ),
  ]
  let kept = to.length
    ? await store.query(line`.entity.eid=${to}&?commit&?doc`)
    : []
  return threadOf(row, messages, edges, kept, REPO)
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

// Mail's seen mark covers the thread history the writer reads. Before the
// first platform answer (and while open), an answer needs no second call.
let answersOf = (t: Thread) => t.messages.filter((m) => m.from == 'platform')

let historyOf = (t: Thread) => ({
  rows: answersOf(t).length || t.completed
    ? [t.eid, ...t.messages.map((m) => m.eid), t.completed?.at ?? 'open']
      .map((eid) => ({ entity: { eid } }))
    : [],
})

/** The mark an answer in this thread passes back once its writer has read the
 * thread ({@link answerAfter}); null while it needs none. */
export let markFor = (t: Thread): string | null => {
  let history = historyOf(t)
  return history.rows.length ? seal(history) : null
}

/** One answer the platform gave in another thread. */
export type Earlier = {
  eid: string
  thread: string
  title: string
  words: string
  at: string
}

/** For a thread an agent opened, what support told the same space in its other
 * threads in the last week, oldest first: what that agent has already heard.
 * A thread said in no space reads its person's other threads. Null for a
 * person's own thread, whose history is everything they were sent. */
export let earlier = async (
  store: Pick<Meta, 'query'>,
  t: Thread,
): Promise<Earlier[] | null> => {
  if (!byAgent(t)) return null
  let of = t.space
    ? line`.comment.target.report.space=${t.space}`
    : t.person
    ? line`.comment.target.support.person=${t.person}`
    : null
  if (!of) return []
  let rows = (await store.query(
    line`${
      sub(of)
    }&!support&.created.at>=7-days-ago&.order=created.at&.fields=comment.target,doc.body,created.at`,
  )).map((r) => ({
    eid: r.entity.eid,
    thread: String((r.comment as Comp).target),
    words: String((r.doc as Comp | undefined)?.body ?? ''),
    at: String((r.created as Comp).at),
  })).filter((m) => m.thread != t.eid)
  if (!rows.length) return []
  let threads = await store.query(
    line`.entity.eid=${[
      ...new Set(rows.map((m) => m.thread)),
    ]}&.fields=doc.title`,
  )
  let titles = new Map(
    threads.map((r) => [r.entity.eid, (r.doc as Comp | undefined)?.title]),
  )
  return rows.map((m) => ({ ...m, title: String(titles.get(m.thread) ?? '') }))
}

/** Post an admin answer or return mail's review without storing anything.
 * The next answer has one id for the set of preceding answers. If two calls
 * see the same history, only one can create that id; the other reads again.
 * Holding off on a write also leaves its fix and completion uncommitted. */
export let answerAfter = async (
  store: Meta,
  t: Thread,
  a: Answer,
  mark: string | null,
  headers: Record<string, string>,
): Promise<string | null> => {
  let history = historyOf(t)
  let review = (thread: Thread) =>
    reviewing(
      historyOf(thread),
      'this support thread, oldest first',
      transcript(thread, null, true),
      [
        a.words,
        a.fix && `Fix: ${a.fix.title || a.fix.eid}`,
        a.complete && 'Mark the thread completed.',
      ].filter(Boolean).join('\n'),
    )
  if (!seen(history, mark)) return review(t)
  let eid = derived(
    'answer',
    JSON.stringify([t.eid, ...answersOf(t).map((m) => m.eid).sort()]),
  )
  let rows = answering(t.eid, a, eid)
  if (rows[0]?.comment) rows[0].$was = { entity: { eid: null } }
  let closing = rows.find((b) => b.completed)
  if (closing) closing.$was = { completed: { at: token(t.completed?.at) } }
  try {
    await write(store, rows, headers)
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    let current = await read(store, t.eid)
    if (!current) throw error
    return review(current)
  }
  return null
}

/** The platform's answer `m` (none: the thread was only marked completed),
 * or the completion `eid` names, as a letter to Shep for a thread its
 * owner opened (@yaks/mail/platform-letter `OWNER`) and somebody outside the
 * fleet completed (support-reply.ts `carry`). Derived from `eid`, so
 * carrying it again writes the same letter. */
export let relayed = (
  env: Host,
  t: Thread,
  m: Message | undefined,
  eid: string,
): Bundle[] =>
  toPlatform(OWNER, derived('relayed', eid), {
    subject: `${m ? 'answered' : 'completed'}: ${t.title}`,
    body: `${noted(t, m, link(env, t.eid))}\n\n—\nthread \`${t.eid}\`\n` +
      `read: \`yak admin support ${t.eid}\``,
    about: eid,
    reply: NOREPLY,
  })

/** Who asks to read a thread, as a door that holds the directory asks it:
 * `person` signed in, narrowed to one space or none. */
export let asking = (
  dir: Pick<Directory, 'at' | 'role'>,
  person: string,
  admin: () => Promise<boolean>,
  narrowed: string | null = null,
): Asking => ({
  person,
  narrowed,
  member: async (space, owner) => {
    let at = await dir.at(space)
    let role = at && await dir.role(at, person)
    return owner ? role == 'owner' : !!role
  },
  admin,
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
): Promise<{ email: string | null; from: string }> => {
  let by = person ? await dir.nameAt(person) : null
  let email = person ? await dir.emailAt(person) : null
  return {
    email,
    from: person
      ? `${by ?? 'someone'}${email ? ` <${email}>` : ''}`
      : 'someone, signed out',
  }
}

/** Whether `by`, who wrote an answer, is one of the fleet's own accounts. */
export let byFleet = async (
  dir: Pick<Directory, 'emailAt'>,
  by: string | null,
): Promise<boolean> => !!by && isFleetAddress(await dir.emailAt(by) ?? '')

/** Whether `person` is the platform's owner: an owner of its meta space
 * (`admin`) who is a person, not the fleet's own admin account. */
export let owns = async (
  person: string | null | undefined,
  email: string | null,
  admin: () => Promise<boolean>,
): Promise<boolean> =>
  !!person && !!email && !isFleetAddress(email) && await admin()

/** Add a person's words to a thread, as the feedback tool and the thread's
 * page both do, with the letter Shep is owed; the message's eid. */
export let adding = async (
  store: Meta,
  env: Host,
  dir: Pick<Directory, 'nameAt' | 'emailAt' | 'appAt'>,
  t: Thread,
  said: Said,
  headers: Record<string, string>,
  /** the release the host runs */
  release: string,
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
        `yaks.app ${release} · ${new Date().toISOString()}`,
        // What the thread was opened about, so this message joins the work
        // on it and its holder hears (@yaks/mail `subjects`).
        ...subjects(t.words).flatMap((eid) => [
          `About: ${eid}`,
          'If that bug is resolved and these words show the fault is back, ' +
          'reopen it with `bug_reopen`. Otherwise it stays resolved.',
        ]),
      ],
    },
    headers,
  )
}
