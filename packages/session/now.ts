// What a session is doing now and how the helpers it set going stand, read off
// their entries. Pure: a store, a page's script and a voice read it, and none
// of them loads a kit for it. ./work.ts draws it.
import type { Bundle, Comp } from '@yaks/graph'
import { progress } from '@yaks/fp/progress'
import { clip } from '@yaks/markdown/clip'
import { type Names, theirs } from './conversation-data.ts'
import { type Marks, statusOf } from './state.ts'
import { passes, worded } from './turn.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

/** How a piece of work stands. */
export type Standing = 'running' | 'waiting' | 'done' | 'failed' | 'stopped'

let WORD: Record<Standing, [string, (string | string[])?]> = {
  running: ['Running', 'active'],
  waiting: ['Waiting', 'caution'],
  done: ['Done', 'positive'],
  failed: ['Failed', 'negative'],
  stopped: ['Stopped'],
}

/** Whether a piece of work is still at it. */
export let going = ({ standing }: { standing?: Standing }): boolean =>
  standing == 'running' || standing == 'waiting'

/** How a piece of work stands as a summary's dot: its word's tone, what is
 * at work filled. */
export let tone = (standing: Standing): string | string[] | undefined =>
  WORD[standing][1]

/** How a piece of work stands, in a word, wherever it is said. */
export let word = (standing: Standing): string => WORD[standing][0]

/** What a session can be doing, as a picture of it at work shows it. */
export type Doing = 'idle' | 'thinking' | 'tool' | 'writing' | 'done' | 'failed'

/** What a conversation's turn is doing while it runs, and since when. */
export type Turn = { what: string; since: string }

/** A piece of work as its row draws it: the session it is, the page it
 * opens, its title, how it stands (nothing yet for a conversation no one
 * has spoken in), its step under way, when it began, when it ended, the
 * line its final reply opens with, what it found or did, and for a helper,
 * its model and, when it runs off yaks.app, the machine by its name. */
export type WorkLine = {
  session: string
  href?: string
  title: string
  standing?: Standing
  step: string
  since: string
  until?: string
  recap?: string
  runs?: string
  model?: string
}

/** A helper as the aside lists it: a piece of work, which always stands
 * some way. */
export type HelperLine = WorkLine & { standing: Standing; report?: string }

/** What the aside holds: the turn under way, and the helpers. On a helper's
 * own page it holds the helper itself (`self`) in the turn's place, which
 * says how it stands, once. */
export type Aside = {
  turn: Turn | null
  helpers: HelperLine[]
  self?: HelperLine
}

/** How long a turn runs before its work counts as long. */
export let LONG = 20_000

/**
 * Whether the conversation is at work that will take a while, `now`: a
 * helper running, or its turn going for `LONG` or more. That is when the
 * page offers an alert for when it is done.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { long } from './now.ts'
 * let now = Date.parse('2026-11-20T09:00:30Z')
 * let turn = (since: string) => ({ what: 'Thinking…', since })
 * let helper = { session: 's', title: '', step: '', since: '' }
 * equal(long({ turn: null, helpers: [] }, now), false)
 * equal(long({ turn: turn('2026-11-20T09:00:20Z'), helpers: [] }, now), false)
 * equal(long({ turn: turn('2026-11-20T09:00:00Z'), helpers: [] }, now), true)
 * equal(long({ turn: null, helpers: [{ ...helper, standing: 'running' }] }, now), true)
 * equal(long({ turn: null, helpers: [{ ...helper, standing: 'done' }] }, now), false)
 * ```
 */
export let long = (aside: Aside, now: number): boolean =>
  aside.helpers.some((x) => x.standing == 'running') ||
  !!aside.turn && now - Date.parse(aside.turn.since) >= LONG

// What a conversation is doing while it works, each a loop the yak plays
// over and over (@yaks/site/mascot `MOVES`).
let AT_WORK: Doing[] = ['thinking', 'tool', 'writing']

/**
 * What the yak beside the box shows, for what the conversation is `doing`
 * and its helpers (@yaks/site/mascot `MOVES`). While the conversation works, that.
 * Once it rests, he shows its helpers: at work while any of them runs, as
 * when the conversation uses a tool, and thinking while they only wait to
 * run. He is one yak for however many there are; the summary's dots count
 * them. With none of them going, how the conversation ended.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { showing, type HelperLine } from './now.ts'
 * let helpers = (...standings: HelperLine['standing'][]): HelperLine[] =>
 *   standings.map((standing) =>
 *     ({ session: standing, title: '', standing, step: '', since: '' }))
 * equal(showing('writing', helpers('running')), 'writing')
 * equal(showing('idle', helpers('done', 'running', 'waiting')), 'tool')
 * equal(showing('done', helpers('running')), 'tool')
 * equal(showing('idle', helpers('waiting', 'failed')), 'thinking')
 * equal(showing('done', helpers('done', 'failed', 'stopped')), 'done')
 * equal(showing('idle', []), 'idle')
 * ```
 */
export let showing = (doing: Doing, helpers: HelperLine[]): Doing =>
  AT_WORK.includes(doing)
    ? doing
    : helpers.some((x) => x.standing == 'running')
    ? 'tool'
    : helpers.some(going)
    ? 'thinking'
    : doing

/** How many marks fit over the button that wears the summary, clear of the
 * button beside it: this many dots, or one fewer and how many more. */
export let DOTS = 3

/**
 * The summary's dots, the turn under way first, then the running helpers,
 * then the rest, as the `Dot` tones that say how each stands. Past `DOTS`,
 * the count of those left out (`more`) takes the last dot's place. And what
 * it says to a screen reader.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { glanceOf, type HelperLine } from './now.ts'
 * let helper = (standing: HelperLine['standing']): HelperLine =>
 *   ({ session: standing, title: '', standing, step: '', since: '' })
 * equal(glanceOf({ turn: null, helpers: [] }), {
 *   dots: [], more: 0, label: 'Nothing running',
 * })
 * equal(
 *   glanceOf({
 *     turn: { what: 'Thinking…', since: '' },
 *     helpers: (['running', 'done', 'done', 'failed', 'waiting'] as const)
 *       .map(helper),
 *   }),
 *   {
 *     dots: ['active', 'active'],
 *     more: 4,
 *     label: 'Working; helpers: 1 running, 2 done, 1 failed, 1 waiting',
 *   },
 * )
 * equal(
 *   glanceOf({
 *     turn: null,
 *     helpers: (['waiting', 'waiting', 'running'] as const)
 *       .map(helper),
 *   }),
 *   {
 *     dots: ['active', 'caution', 'caution'],
 *     more: 0,
 *     label: 'Helpers: 2 waiting, 1 running',
 *   },
 * )
 * equal(
 *   glanceOf({ turn: null, helpers: [helper('done')] }).label,
 *   'Nothing running; helpers: 1 done',
 * )
 * ```
 */
export let glanceOf = (
  { turn, helpers, self }: Aside,
): { dots: (string | string[] | undefined)[]; more: number; label: string } => {
  let dots = [
    ...turn ? [tone('running')] : [],
    ...self ? [tone(self.standing)] : [],
    ...ordered(helpers, Infinity).toSorted((a, b) =>
      Number(b.standing == 'running') - Number(a.standing == 'running')
    ).map((x) => tone(x.standing)),
  ]
  let drawn = dots.length > DOTS ? DOTS - 1 : dots.length
  let counts = new Map<Standing, number>()
  for (let x of helpers) {
    counts.set(x.standing, (counts.get(x.standing) ?? 0) + 1)
  }
  let counted = [...counts].map(([standing, n]) => `${n} ${standing}`)
    .join(', ')
  let own = self
    ? word(self.standing)
    : turn
    ? 'Working'
    : helpers.some(going)
    ? ''
    : 'Nothing running'
  return {
    dots: dots.slice(0, drawn),
    more: dots.length - drawn,
    label: !own
      ? `Helpers: ${counted}`
      : counted
      ? `${own}; helpers: ${counted}`
      : own,
  }
}

// The calls a session made that no result answers yet.
let unanswered = (entries: Bundle[]) => {
  let answered = new Set(
    entries.filter((b) => b.result).map((b) => String(comp(b, 'result')!.call)),
  )
  return entries.filter((b) => b.call && !answered.has(b.entity.eid))
}

/** How a notice that a reply is held up begins (`now`). */
export let HELD_UP = 'Your message is saved.'

let atWork = (entries: Bundle[], marks?: Marks) =>
  ['pending', 'running'].includes(statusOf(entries, marks))

/** What the session is doing now, in a line; nothing once it ended, however
 * it ended: its lines say how. Between calls `words` says the last step's
 * words ahead of thinking; without it, only that it thinks. `who` names who
 * is answering, in a notice that a reply is held up. */
export let now = (
  entries: Bundle[],
  names: Names,
  words = true,
  marks?: Marks,
  who?: string,
): string => {
  if (!atWork(entries, marks)) return ''
  let latest = entries.findLast((b) => b.ask || theirs(b))
  if (latest?.ask && latest.provisional) {
    let on = comp(latest, 'provisional')?.resume_on
    return progress({ state: 'retry', waiting: !!on }, {
      kept: HELD_UP,
      pending: who
        ? `The model didn’t finish the reply. ${who} will try again automatically.`
        : 'The model didn’t finish the reply and will try again automatically.',
      waiting: on == 'funds'
        ? `${who ?? 'The reply'} will resume when the space has funds again.`
        : `${who ?? 'The reply'} will resume when your machine reconnects.`,
      failed: 'The model stopped before finishing the reply.',
    }).message
  }
  let open = unanswered(entries)
  if (open.length) {
    return open.map((b) => {
      let c = comp(b, 'call')!
      return names(String(c.to), c.args as Record<string, unknown>).doing
    }).join(' ')
  }
  // Between calls the model is thinking; say what it last did, so a turn of
  // silent tool calls reads as work moving, not a stalled "Thinking…". Only
  // calls since the words it answers count: an earlier turn's are not this work.
  let turn = entries.slice(entries.findLastIndex(theirs) + 1)
  let last = comp(turn.findLast((b) => b.call), 'call')
  let done = words && last &&
    names(String(last.to), last.args as Record<string, unknown>).done
  return done ? `${done}; thinking…` : 'Thinking…'
}

let at = (b: Bundle | undefined) => String(comp(b, 'created')?.at ?? '')

/**
 * The turn a session has under way, for the aside (./work.ts): the
 * tools it waits on, from the first one called, or its model thinking, from
 * the line it answers; none once it ended.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { now, turnOf } from './now.ts'
 * let names = (to: string) => ({ doing: `Running ${to}…`, done: '' })
 * let line = (seq: number, b: object) => ({
 *   entity: { eid: `e${seq}` }, entry: { session: 's', seq },
 *   created: { at: `2026-11-08T15:00:0${seq}.000Z` }, ...b,
 * })
 * let asked = [
 *   line(1, { content: { body: 'Sort my people' }, using: {} }),
 *   line(2, { ask: {}, using: {} }),
 * ]
 * equal(turnOf(asked.slice(0, 1), names), {
 *   what: 'Thinking…', since: '2026-11-08T15:00:01.000Z',
 * })
 * equal(turnOf([...asked, line(3, { call: { to: 'shell' } })], names), {
 *   what: 'Running shell…', since: '2026-11-08T15:00:03.000Z',
 * })
 * let ran = (to: string) => ({ doing: '', done: `Ran ${to}` })
 * let answered = [...asked, line(3, { call: { to: 'shell' } }),
 *   line(4, { result: { call: 'e3' } }), line(5, { ask: {}, using: {} })]
 * equal(turnOf(answered, ran)?.what, 'Ran shell; thinking…')
 * equal(now(answered, ran, false), 'Thinking…')
 * let again = line(6, { content: { body: 'And my places' }, using: {} })
 * equal(turnOf([...answered, again], ran)?.what, 'Thinking…')
 * equal(turnOf([...asked, line(3, { output: {}, content: { body: 'Done.' } })], names), null)
 * ```
 */
export let turnOf = (
  entries: Bundle[],
  names: Names,
  marks?: Marks,
  who?: string,
): Turn | null => {
  let what = now(entries, names, true, marks, who)
  if (!what) return null
  let open = unanswered(entries)
  return { what, since: at(open[0] ?? entries.at(-1)) }
}

/** Where a helper stands for a place to run (./admission.ts
 * `dispatchStatus`): queued behind others, or stepped aside while its own
 * helpers work. */
export type Place = 'queued' | 'waiting' | 'active' | null

// How a session that is not at work stands, by its status.
let STANDING: Record<string, Standing> = {
  settled: 'done',
  failed: 'failed',
  stopped: 'stopped',
  empty: 'waiting',
}

/** How a session stands, by its lines: waiting to start, running, or how
 * it ended. */
export let standingIn = (entries: Bundle[], marks?: Marks): Standing =>
  atWork(entries, marks)
    ? 'running'
    : STANDING[statusOf(entries, marks)] ?? 'done'

/**
 * A helper as the aside lists it, from its newest lines: how it stands, its
 * step under way or the fact it stopped, when it began and, once it ended,
 * when, and the line its final reply opens with, what it found or did.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { helperLine } from './now.ts'
 * let names = (to: string) => ({ doing: `Running ${to}…`, done: '' })
 * let line = (seq: number, b: object) => ({
 *   entity: { eid: `e${seq}` }, entry: { session: 'h', seq },
 *   created: { at: `2026-11-08T15:00:0${seq}.000Z` }, ...b,
 * })
 * let begun = [line(1, { content: { body: 'Import the CSV' }, using: {} }), line(2, { ask: {}, using: {} })]
 * let of = { session: 'h', title: 'Import the CSV', since: '2026-11-08T15:00:00.000Z' }
 * equal(helperLine({ ...of, entries: [...begun, line(3, { call: { to: 'shell' } })] }, names), {
 *   ...of, standing: 'running', step: 'Running shell…',
 * })
 * equal(helperLine({ ...of, entries: [] }, names), {
 *   ...of, standing: 'waiting', step: 'Waiting to start',
 * })
 * equal(helperLine({ ...of, entries: begun, place: 'queued' }, names), {
 *   ...of, standing: 'waiting', step: 'Waiting for a place to run',
 * })
 * equal(helperLine({ ...of, entries: [...begun, line(3, { output: {}, content: { body: '**Imported 40 rows.**\n\nThe rest were there.' } })] }, names), {
 *   ...of, standing: 'done', step: '', until: '2026-11-08T15:00:03.000Z', recap: '**Imported 40 rows.**',
 * })
 * equal(helperLine({ ...of, entries: [...begun, line(3, { exception: {}, content: { body: 'The sandbox stopped.\nat …' } })] }, names).step,
 *   'The helper stopped before finishing. Open the work to see which steps completed.')
 * ```
 */
export let helperLine = (
  helper: {
    session: string
    title: string
    since: string
    entries: Bundle[]
    fork?: boolean
    place?: Place
    marks?: Marks
    /** who answers in it, for a notice that its reply is held up */
    who?: string
    href?: string
    runs?: string
    model?: string
  },
  names: Names,
): HelperLine => {
  let { entries, fork, place, marks, who, ...of } = helper
  let stands = standingIn(entries, marks)
  let [standing, step]: [Standing, string] = stands == 'waiting'
    ? ['waiting', 'Waiting to start']
    : stands == 'failed'
    ? [
      'failed',
      'The helper stopped before finishing. Open the work to see which steps completed.',
    ]
    : stands != 'running'
    ? [stands, '']
    : place == 'queued'
    ? ['waiting', 'Waiting for a place to run']
    : place == 'waiting'
    ? ['waiting', 'Waiting on its helpers']
    : ['running', now(entries, names, true, marks, who)]
  let report = standing == 'done' ? reportOf(entries, !!fork) : ''
  let recap = recapOf(report)
  return {
    ...of,
    standing,
    step,
    ...going({ standing }) ? {} : { until: at(entries.at(-1)) },
    ...recap ? { recap } : {},
    ...fork && report ? { report } : {},
  }
}

// The final reply alone, not a checkpoint or the signal to say nothing, which
// leaves a helper's reply before it as its report.
let reportOf = (entries: Bundle[], fork: boolean) => {
  let last = entries.findLast((b) =>
    b.output && b.content && !b.notice && !b.reasoning &&
    (fork || !passes(String(comp(b, 'content')?.body ?? '')))
  )
  let report = worded(String(comp(last, 'content')?.body ?? '')).trim()
  return passes(report) ? '' : report
}

// A compact recap for lists. The conversation's fork card has the report.
let recapOf = (report: string) =>
  clip(
    report.split('\n').map((l) =>
      l.replace(/^(?:\s*(?:#+|>|[*-](?=\s)))*\s*/, '').trimEnd()
    ).find(Boolean) ?? '',
    RECAP,
  )

let RECAP = 280

/** What the session is doing as its yak shows it (@yaks/site/mascot `MOVES`):
 * thinking or using a tool while it works, done or failed as it ends, and
 * idle once stopped or before it starts. Writing is heard only as it is
 * written. */
export let doingOf = (entries: Bundle[]): Doing => {
  let status = statusOf(entries)
  if (atWork(entries)) return unanswered(entries).length ? 'tool' : 'thinking'
  return status == 'settled' ? 'done' : status == 'failed' ? 'failed' : 'idle'
}

/** How long a helper stays listed once it ended, in milliseconds. */
export let KEPT = 86_400_000

/**
 * The helpers to list: those at work first, then the newest, without those
 * that ended more than `KEPT` before `now`; at most `most`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { ordered, type HelperLine } from './now.ts'
 * let now = Date.parse('2026-11-13T12:00:00Z')
 * let helper = (session: string, standing: HelperLine['standing'], since: string, until?: string): HelperLine =>
 *   ({ session, title: '', standing, step: '', since, ...until ? { until } : {} })
 * equal(ordered([
 *   helper('old', 'done', '2026-11-10T09:00:00Z', '2026-11-10T09:01:00Z'),
 *   helper('new', 'done', '2026-11-13T09:00:00Z', '2026-11-13T09:01:00Z'),
 *   helper('long', 'running', '2026-11-09T09:00:00Z'),
 * ], 8, now).map((h) => h.session), ['long', 'new'])
 * ```
 */
export let ordered = (
  helpers: HelperLine[],
  most = 8,
  now: number = Date.now(),
): HelperLine[] =>
  helpers.filter((x) =>
    going(x) || !x.until || !(now - Date.parse(x.until) >= KEPT)
  ).toSorted((a, b) =>
    Number(going(b)) - Number(going(a)) || b.since.localeCompare(a.since)
  ).slice(0, most)
