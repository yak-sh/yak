// What a call's voice knows of the Operator it speaks for (T-145832): the
// newest of the person's conversation, the work the Operator has going for
// them and how far it got, what waits on them in their Updates, and their
// apps. It is told the newest of the conversation as the call starts
// (@yaks/speech/talking), and looks up any of it with its status tools
// (`looks`). All of it is read: every action stays with the Operator,
// which the voice asks (operator-call-words.ts `ASK`).
import { word } from '@yaks/session/now'
import { line } from '@yaks/query'
import { clockItem } from '@yaks/dashboard/local-time'
import type { Directory } from '@yaks/directory/directory'
import { pretty } from '@yaks/ui/relative'
import { rootAt } from './operator-root.ts'
import { type Helping, helpingOf } from './operator-host.ts'
import type { OperatorStore } from './operator-store.ts'
import { updatesOf } from './operator-updates.ts'
import { message } from '@yaks/model'
import { kindOf, ordered, source, textOf } from '@yaks/session'
import type { Comp } from '@yaks/graph'
import type { Tool } from '@yaks/session'
import { inputSource } from './operator-source.ts'

type Store = OperatorStore

/** Whose Operator a call's voice speaks for, and where it reads. */
export type Glance = {
  store: Store
  space: string
  person: string
  /** the directory their apps are read from */
  dir: Pick<Directory, 'reachable'>
  /** now, in milliseconds: the runtime's */
  now?: () => number
  zone?: () => Promise<string | undefined>
}

// How many of the conversation's newest lines the voice is told as the call
// starts, and how many its `conversation` tool reads.
let RECENT = 20, EARLIER = 60
// The longest one line it is told runs, in characters.
let LONGEST = 400

// Server text says a moment in UTC.
let moment = (iso: string): string =>
  pretty(iso, 'UTC') ? `${pretty(iso, 'UTC')} UTC` : ''

let cut = (text: string, most = LONGEST) => {
  let flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > most ? flat.slice(0, most) + '…' : flat
}

/** The newest `most` lines of the person's conversation, oldest first, or
 * nothing when they have said nothing yet. */
export let recentOf = async (
  g: Glance,
  most: number = RECENT,
): Promise<string> => {
  // Most entries are steps and tool calls, not words.
  let entries = await g.store.g.read(
    line`.entry.session=${await rootAt(
      g.store,
      g.space,
      g.person,
    )}&.order=-entry.seq&.limit=${most * 8}&*`,
  )
  let names = new Map([[g.person, 'the person']])
  return ordered(entries).flatMap((entry) => {
    if (
      entry.archived || entry.checkpoint ||
      !['input', 'output'].includes(kindOf(entry) ?? '')
    ) return []
    let text = textOf(entry)
    if (!text || entry.prompt) return []
    let from = (entry.entry as Comp).from as string | undefined
    from ??= inputSource(entry) ?? source(entry, names) ?? 'the Operator'
    let at = moment(String((entry.created as Comp | undefined)?.at ?? ''))
    let words = message({ kind: 'user', text: cut(text) }, from).text
    return [`${at ? at + ', ' : ''}${words}`]
  }).slice(-most).join('\n\n')
}

// One piece of work as the voice hears it: what was asked, how it stands and
// since when, and while it works what it is doing and how far it got.
let workLine = (w: Helping) =>
  [
    `- ${cut(w.title, 160)}: ${word(w.standing)}, ${moment(w.at)}`,
    w.standing == 'running' && w.step && `  doing now: ${w.step}`,
    w.wrote && `  latest it wrote: ${cut(w.wrote)}`,
  ].filter(Boolean).join('\n')

/** The work the Operator set going for them, newest first: what is under way,
 * and what it finished lately. */
export let workingOf = async (g: Glance, most = 6): Promise<string> => {
  let work = await helpingOf(g.store, g.space, g.person, most)
  return work.length
    ? work.map(workLine).join('\n')
    : 'No work has been started for them.'
}

/** What waits on them in their Updates (a question only they can answer,
 * with its choices), then the newest of what they were told. */
export let updatesText = async (
  g: Glance,
  most = 8,
  ids = false,
): Promise<string> => {
  let { updates } = await updatesOf(g.store, g.person, g.space, most)
  return updates.length
    ? updates.map((u) =>
      `- ${u.needs ? 'Needs them' : u.unread ? 'Unread' : 'Seen'}, ${
        moment(u.at)
      }: ${u.subject ? `${u.subject}. ` : ''}${cut(u.words, 240)}${
        u.choices?.length
          ? ` (choices: ${u.choices.map((c) => c.label).join(', ')})`
          : ''
      }${ids ? ` (id ${u.eid})` : ''}`
    ).join('\n')
    : 'Their Updates are empty.'
}

/** The questions they answered in their Updates lately, newest first, each
 * with the choice they pressed; an answer leaves their Updates. Words they
 * wrote about an update came to the conversation as their own. */
export let answeredText = async (g: Glance, most = 8): Promise<string> => {
  let rows = await g.store.g.read(
    line`.decision&.decided.by=${g.person}&.order=-decided.at&.limit=${most}&.fields=decision.question,decided.choice,decided.at`,
  )
  return rows.length
    ? rows.map((r) => {
      let asked = r.decision as Comp, said = r.decided as Comp
      return `- ${moment(String(said.at))}: ${
        cut(String(asked.question ?? ''), 240)
      } They chose: ${said.choice}`
    }).join('\n')
    : 'They have answered nothing there yet.'
}

/** Their Updates, then what they answered there lately. */
let updatesAnswered = async (g: Glance, most?: number, ids = false) =>
  `${await updatesText(g, most, ids)}\n\nAnswered lately:\n${await answeredText(
    g,
  )}`

/** The Operator's own read of the person's Updates, as their page lists
 * them: what waits on them, the newest of what they were told, and what
 * they answered lately. Only theirs: their Updates are no one else's. */
export let updatesList = (g: Glance): Tool => ({
  name: 'updates_list',
  title: 'Read their Updates',
  step: {
    doing: 'Reading your Updates…',
    done: 'Read your Updates',
    icon: 'read',
  },
  readOnly: true,
  description:
    'The Updates of the person you work for, as their page lists them: what waits on them (questions only they can answer, with the choices), the newest of what they were told with whether they have seen it, and what they answered there lately. Read it before telling them something again or asking what they decided. Each Update ends with its id, which updates_dismiss takes.',
  parameters: NONE,
  run: () => updatesAnswered(g, 20, true),
})

let appLines = (apps: Awaited<ReturnType<Directory['reachable']>>) =>
  apps.length
    ? apps.map(({ space, app }) =>
      `- ${space.slug}/${app.slug}: ${app.title || app.slug}`
    ).join('\n')
    : 'They have no apps.'

/** Their apps, in every space they are in, as space/app and its title. */
export let appsText = async (g: Glance): Promise<string> =>
  appLines(await g.dir.reachable(g.person, true))

/** What the voice is told as the call starts: the time and the newest of
 * the conversation. */
export let recentText = async (g: Glance): Promise<string> => {
  let [said, zone] = await Promise.all([recentOf(g), g.zone?.()])
  return [
    clockItem(zone, g.now?.()),
    said
      ? `The newest of your conversation with them, oldest first:\n${said}`
      : 'They have not talked with you before.',
  ].join('\n')
}

// How many apps a voice is told of as the call starts.
let APPS = 100

/** How things stand as the call starts, for a voice with no status tools of
 * its own: their apps, the work under way and their Updates. */
export let statusText = async (g: Glance): Promise<string> => {
  let [apps, work, updates] = await Promise.all([
    g.dir.reachable(g.person, true),
    workingOf(g),
    updatesAnswered(g),
  ])
  let rest = apps.length - APPS
  return [
    `Their apps (${apps.length}), as space/app and title:\n${
      appLines(apps.slice(0, APPS))
    }${rest > 0 ? `\n(and ${rest} more)` : ''}`,
    `Your work for them, newest first:\n${work}`,
    `Their Updates:\n${updates}`,
  ].join('\n\n')
}

/** A status tool of the call's voice: read-only, answered at once. */
export type Look = {
  name: string
  description: string
  parameters: object
  read: () => Promise<string>
}

let NONE = { type: 'object', properties: {} }

/** The voice's status tools, beside `ask`: each reads, none acts. */
export let looks = (g: Glance): Look[] => [
  {
    name: 'work',
    description:
      'What you are working on for them and what you finished lately, newest first: how each piece stands, the step under way, and the latest it wrote. Use it when they ask how something is going.',
    parameters: NONE,
    read: () => workingOf(g, 12),
  },
  {
    name: 'updates',
    description:
      'What waits on them in their Updates (questions only they can answer, with the choices), the newest of what they were told, and what they answered there lately. Use it when they ask whether anything needs them or what happened.',
    parameters: NONE,
    read: () => updatesAnswered(g),
  },
  {
    name: 'apps',
    description:
      'Their apps, in every space they are in, as space/app and its title. Use it when they ask which apps they have.',
    parameters: NONE,
    read: () => appsText(g),
  },
  {
    name: 'conversation',
    description:
      'More of your conversation with them than you were told, oldest first, with when and how each line came. Use it when they ask what was said earlier.',
    parameters: NONE,
    read: () => recentOf(g, EARLIER).then((s) => s || 'Nothing was said yet.'),
  },
]
