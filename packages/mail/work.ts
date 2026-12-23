// A letter that reaches a project is work for it, the way a bug the tracker
// opens is (@yaks/heal files a task for each). Hearing it is not enough: a
// session of the project hears an arrival once on its bus (@yaks/session) and
// marks it `notified`, and a session that heard it and went on with other work
// left nothing behind that says a person is still waiting. So the arrival
// files a task in the project, which stays open on its board until an answer
// goes out or an agent closes it.
//
//   mail_task      an arrival to a project, or to an address filed under one
//                  (hello@yaks.app under yaks.app), files `task{}` +
//                  `doc{title, body}` + `filed{project, priority}`, linked to
//                  the letter by an `about` edge. A letter that says what
//                  else it is about ({@link subjects}) links its task to that
//                  too, or joins the open task already about it, with a
//                  comment there that knocks whoever holds it, so one matter
//                  is worked once. A letter from
//                  a machine's address (./answers.ts `automated`) files none:
//                  nobody can answer it, so its task would never close
//   mail_answered  a letter this graph delivered about it (./answers.ts
//                  `answering`: its reply, or one sent about it) completes
//                  the task the letter filed
//   mail_dismissed the letter's task cancelled says the letter needs no
//                  answer, so the letter is archived (`archived{at, by, via}`
//                  copied from the cancel), which takes it off the unanswered
//                  list (`yak admin errors`)
//
// All three are declared under the `local` option: a graph whose addresses are
// entities that read it (an agent, a project) is one where a letter is work
// for whoever works here; where a person reads the mail in a mail client, the
// mailbox is the destination and files nothing.
//
// The task's eid derives from the letter, so a run interrupted and run again
// finds the task it wrote, and the reply finds the task to complete without a
// search. Every word is the vocabulary's to declare: a graph without tasks,
// projects or edges files nothing, or files without the link.

import { and, eq, line, list, present } from '@yaks/query'
import type { Bundle, Comp, Eid, ReadTx } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import type { Vocab } from '@yaks/vocab'
import { identityEid } from '@yaks/graph/identity'
import { link } from '@yaks/edge'
import { DELIVER, DELIVERED, EMAIL, MAIL } from './comp.ts'
import { answering, automated, sender } from './answers.ts'

/** The task a letter filed: derived from the letter, so it is found again. */
export let taskEid = (letter: Eid): Eid => identityEid('mail_task', [letter])

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let one = async (tx: ReadTx, eid: string): Promise<Bundle | undefined> =>
  eid ? (await tx.get([eid]))[0] : undefined

/** What a letter says it is about: each eid on a line of its own as
 * `About: <eid>`, which the platform's report of a tracked bug ends with.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { subjects } from './work.ts'
 * let bug = 'f6fb64ae-cf32-8447-aab6-c87cbe042147'
 * equal(subjects(`It broke.\n\nAbout: ${bug}\n`), [bug])
 * equal(subjects(`About ${bug}, see above`), [])
 * ```
 */
export let subjects = (body: string): Eid[] => [
  ...new Set(
    [...body.matchAll(
      /^About: ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\s*$/gim,
    )]
      .map(([, eid]) => eid.toLowerCase()),
  ),
]

/** The open task already about one of `about`, if any. */
let openAbout = async (
  tx: ReadTx,
  about: Eid[],
): Promise<Bundle | undefined> => {
  if (!about.length) return
  let links = await tx.read(
    and(present('about'), eq('edge.to', list(...about))),
  )
  let tasks = await tx.get(links.map((l) => str(comp(l, 'edge').from)))
  return tasks.find((t) => t?.task && !t.completed && !t.cancelled)
}

/** The project a letter reached: its target when that is a project, or the
 * project the target's address is filed under. */
let projectOf = async (tx: ReadTx, target: string): Promise<string> => {
  let to = await one(tx, target)
  if (!to) return ''
  if (to.project) return target
  return to[EMAIL] ? str(comp(to, 'filed').project) : ''
}

/** The task a letter files, for an agent to answer it. */
let filing = (letter: Bundle, project: Eid): Bundle[] => {
  let eid = letter.entity.eid
  let mail = comp(letter, MAIL)
  let from = str(mail.reply_address) || str(mail.from)
  let subject = str(comp(letter, 'doc').title).split('\n')[0] || '(no subject)'
  return [{
    entity: { eid: taskEid(eid) },
    task: {},
    doc: {
      title: `Letter from ${from || 'someone'}: ${
        subject.length > 160 ? `${subject.slice(0, 160)}…` : subject
      }`,
      body: `A letter${from ? ` from ${from}` : ''} reached this project. ` +
        `Read it with \`yak mail show ${eid}\`. A reply (\`yak mail ` +
        'reply`) or a letter sent `--about` it completes this task. An ' +
        'answer given where the letter asks for one instead, such as a ' +
        'support thread it names, does not, so complete the task once it is ' +
        'given. When the letter needs no answer, cancel this task: that ' +
        'archives the letter.',
    },
    filed: { project, priority: 1 },
  }]
}

/** What tells whoever works `task` that a letter about it waits too: a comment
 * there that is also a knock at it, so the session holding it hears now. */
let joining = (letter: Eid, task: Eid, knock: boolean): Bundle => ({
  entity: { eid: identityEid('mail_joined', [letter]) },
  comment: { target: task },
  ...knock ? { knock: { target: task } } : {},
  doc: {
    body:
      `A letter about this arrived. Read it with \`yak mail show ${letter}\` ` +
      'and answer it where it asks before completing this task.',
  },
})

/** `mail_task`, `mail_answered` and `mail_dismissed`, for a graph whose vocabulary has tasks
 * filed under projects; under any other, neither does anything. */
export let work = (vocab?: Vocab): Handlers => ({
  mail_task: async (event, tx, write) => {
    if (!vocab?.comp('task') || !vocab.prop('filed', 'project')) return
    let letter = await one(tx, event.entity.eid)
    if (!letter?.[MAIL] || letter[DELIVER] || automated(sender(letter))) return
    let project = await projectOf(tx, str(comp(letter, MAIL).target))
    if (!project || await one(tx, taskEid(letter.entity.eid))) return
    let eid = letter.entity.eid
    let linked = vocab.comp('edge') && vocab.comp('about')
    let about = linked ? subjects(str(comp(letter, 'doc').body)) : []
    let joined = await openAbout(tx, about)
    if (joined) {
      await write([
        link(joined.entity.eid, 'about', eid),
        ...vocab.comp('comment')
          ? [joining(eid, joined.entity.eid, !!vocab.comp('knock'))]
          : [],
      ])
      return
    }
    await write([
      ...filing(letter, project),
      ...linked
        ? [eid, ...about].map((to) => link(taskEid(eid), 'about', to))
        : [],
    ])
  },
  mail_answered: async (event, tx, write) => {
    let reply = await one(tx, event.entity.eid)
    if (!reply?.[DELIVER] || !reply[DELIVERED]) return
    let tasks = await Promise.all(
      answering(reply).map((letter) => one(tx, taskEid(letter))),
    )
    let open = tasks.filter((t) => t?.task && !t.completed && !t.cancelled)
    if (open.length) {
      await write(open.map((t) => ({ entity: t!.entity, completed: {} })))
    }
  },
  mail_dismissed: async (event, tx, write) => {
    if (!vocab?.comp('archived') || !vocab.comp('about')) return
    let task = await one(tx, event.entity.eid)
    let cancelled = task?.cancelled as Comp | undefined
    if (!cancelled) return
    let links = await tx.read(
      line`.about&.edge.from=${task!.entity.eid}`,
    )
    let letters = await tx.get(
      links.map((l) => str(comp(l, 'edge').to))
        .filter((to) => taskEid(to) == task!.entity.eid),
    )
    let waiting = letters.filter((l) => l?.[MAIL] && !l.archived)
    if (waiting.length) {
      let { at, by, via } = cancelled
      await write(waiting.map((l) => ({
        entity: l!.entity,
        archived: Object.fromEntries(
          Object.entries({ at, by, via }).filter(([, v]) => v != undefined),
        ),
      })))
    }
  },
})
