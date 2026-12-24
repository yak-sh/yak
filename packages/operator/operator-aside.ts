import type { ReactNode } from 'react'
// What the chat is doing now (yaks.app's operator-page.ts `talkPage`), at the top of the
// pane at the page's right (yaks.app's frame.ts `Aside`): what the conversation is
// doing, and the helpers it set going, each with its title, how it stands
// and, while it works, its step and how long it has taken, or once it ended,
// how long ago. Where the pane is not in sight (put away, or a phone), the
// bar's button to it wears a summary (`Glance`), a dot for the turn and for
// each helper and a "+N" past `DOTS`. The current kernel reads what the
// Builder collected (./operator-picture.ts) and draws the first view. The
// page draws each live update from what that same kernel computed,
// and keeps each duration current. A helper
// that ended leaves the list a day later (`KEPT`); its place in the
// conversation still opens it. A helper's row (`Work`) is the one every
// place on the page draws it with: the Helpers box, the step that started
// it, the aside on its own page, and the admin's list of the Operator's work.
import { createElement as h, Fragment, type ReactNode as Node } from 'react'
import { markdown } from '@yaks/ui/prose'
import { onScreen } from '@yaks/render/screen'
import { MarkdownInline } from '@yaks/markdown'
import {
  Card,
  Dot,
  el,
  More,
  Popover,
  Rows,
  withContents,
} from '@yaks/ui/parts'
import { going, Mark, type Standing, tone, word } from './work-standing.ts'
import type { Doing } from '@yaks/platform/mascot'

/** What a conversation's turn is doing while it runs, and since when. */
export type Turn = { what: string; since: string }

/** A piece of work as its row draws it: the session it is, the page it
 * opens, its title, how it stands (nothing yet for a conversation no one
 * has spoken in), its step under way, when it began, when it ended, the
 * line its final reply opens with, what it found or did, and for a helper,
 * its model and, when it runs off yaks.app, the machine by its name. */
export type Work = {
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
export type HelperLine = Work & { standing: Standing; report?: string }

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
 * page offers an alert for when it is done (yaks.app's operator-page.ts
 * `alertsOffer`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { long } from './operator-aside.ts'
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
// over and over (mascot.ts `MOVES`).
let AT_WORK: Doing[] = ['thinking', 'tool', 'writing']

/**
 * What the yak beside the box shows, for what the conversation is `doing`
 * and its helpers (mascot.ts `MOVES`). While the conversation works, that.
 * Once it rests, he shows its helpers: at work while any of them runs, as
 * when the conversation uses a tool, and thinking while they only wait to
 * run. He is one yak for however many there are; the summary's dots count
 * them. With none of them going, how the conversation ended.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { showing, type HelperLine } from './operator-aside.ts'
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

/** A piece of work as a row, wherever it is drawn: a pip saying how it
 * stands (its word for a screen reader) beside its title in a line, the row
 * opening its page, over what `about` says of it first and, while it works,
 * its step and how long it has taken, or once it ended, how long ago, and
 * its model (and machine, off yaks.app); then what it came to (its recap),
 * or with `fold` (the Helpers box) under a `More`
 * fold, closed unless `open`. The page puts a newer drawing of a helper in
 * place of each by its session (`[data-help]`). */
export let Work = (
  { work: x, about = [], now, fold = false, open = false, report }: {
    work: Work
    about?: Node[]
    report?: string
    now?: number
    fold?: boolean
    open?: boolean
  },
): ReactNode => {
  let recap = !report && x.recap && !going(x)
    ? h(Rows.Meta, { 'data-recap': '' }, h(MarkdownInline, { source: x.recap }))
    : null
  let runs = [x.runs, x.model].filter(Boolean).join(' · ')
  let more = recap
  let title = [x.standing && h(Mark, { standing: x.standing }), ' ', x.title]
  return h(
    Rows.Item,
    {
      'data-eid': x.session,
      'data-help': x.session,
      'data-going': going(x) ? '' : undefined,
    },
    h(
      Rows.Link,
      {
        'data-tip': x.title,
        ...x.href ? { as: 'a', href: x.href } : {},
      },
      h(Rows.Name, { mod: 'line' }, title),
      h(
        Rows.Meta,
        null,
        [
          ...about,
          going(x) && x.step.replace(/…$/, ''),
          x.until && !going(x)
            ? h(Popover.Time, { at: x.until, now })
            : h(Popover.Time, { at: x.since, now, lasting: true }),
          runs && h('span', { 'data-runs': '' }, runs),
        ].filter(Boolean).flatMap((part, i) => i ? [' · ', part] : [part]),
      ),
    ),
    more && fold
      ? h(
        More,
        { mod: 'quiet', open, 'data-fold': '' },
        h(More.Summary, null, 'More'),
        h(More.Body, null, more),
      )
      : more,
    report ? h(Rows.Detail, { 'data-report': '' }, markdown(report)) : null,
  )
}

/** A helper as its conversation shows it, under the newest reply of the
 * turn that started it: its row on a card of its own, so it reads at a
 * glance on a phone, breathing while it works and, once it ended, saying
 * what it came to. The same drawing is the web page's and the iOS app's
 * (operator-draw.ts `helperRow`). */
export let Helping = (
  { work, now }: { work: HelperLine; now?: number },
): ReactNode =>
  h(Card, null, h(Rows, null, h(Work, { work, now, report: work.report })))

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
 * import { glanceOf, type HelperLine } from './operator-aside.ts'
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

/** The summary the bar's button to the aside wears (yaks.app's frame.ts `Aside`'s
 * `mark`) where the aside is put away: dots and "+N" after the icon. Its
 * `data-label` describes the activity to screen readers. */
export let Glance = ({ aside }: { aside: Aside }): ReactNode => {
  let { dots, more } = glanceOf(aside)
  return h(
    'span',
    {
      className: 'Talk_Glance',
      'data-glance': '',
    },
    dots.map((mod) => h(Dot, { mod, 'aria-hidden': 'true' })),
    more ? h(Popover.Count, { 'aria-hidden': 'true' }, `+${more}`) : null,
  )
}

let AsideBody: ReturnType<typeof withContents> = withContents(
  el('div', 'Talk_Aside'),
)
let HappeningBody: ReturnType<typeof withContents> = withContents(
  el('div', 'Talk_Happening'),
)

/** The aside's own cards: a helper's row on its page, then the helpers. The
 * page draws them again as the work goes (./operator-aside-browser.ts). */
export let Happening = (
  { aside, now }: { aside: Aside; now: number },
): ReactNode =>
  h(
    Fragment,
    null,
    aside.self
      ? h(
        Card,
        { 'data-self': '' },
        h(Rows, null, h(Self, { self: aside.self, now })),
      )
      : null,
    h(
      Card,
      {
        title: 'Helpers',
        'data-helpers': '',
        ...onScreen('helpers', {
          label: 'Helpers',
          purpose: 'Work the Operator delegated and how it is progressing.',
        }),
      },
      h(
        Rows,
        { 'data-helping': '' },
        aside.helpers.map((helper) =>
          h(Work, { key: helper.session, work: helper, now, fold: true })
        ),
      ),
    ),
  )

/** The aside: on a helper's page the helper's own row (`self`), which says
 * how it stands, when it began or ended, what it came to and its model;
 * then Helpers once a helper was started, and below them `reach`, the ways
 * to reach the Operator (yaks.app's operator-ways.ts). The turn under way is said once,
 * under the conversation's lines (operator-talk.ts `Talk`), never here too.
 * Hidden while no helper was started and there is nothing below them. */
export let Aside = (
  { aside, now, reach }: { aside: Aside; now: number; reach?: Node },
): ReactNode =>
  h(
    AsideBody,
    {
      id: 'aside-now',
      'data-aside': '',
      'aria-label': 'What is happening now',
    },
    h(
      HappeningBody,
      { 'data-happening': '' },
      h(Happening, { aside, now }),
    ),
    reach,
  )

/** A helper's own row on its own page, which opens nowhere: it is there. */
export let Self = (
  { self, now }: { self: HelperLine; now?: number },
): ReactNode[] => h(Work, { work: { ...self, href: undefined }, now })

/** How long a helper stays listed once it ended, in milliseconds. */
export let KEPT = 86_400_000

/**
 * The helpers to list: those at work first, then the newest, without those
 * that ended more than `KEPT` before `now`; at most `most`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { ordered, type HelperLine } from './operator-aside.ts'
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
