// A session's work, drawn with the kit: a piece of work as the one row every
// list draws it with, a helper's card, and what a session is doing now over
// the helpers it set going. ./now.ts reads what they say.
import { createElement as h, Fragment, type ReactNode } from 'react'
import { markdown } from '@yaks/ui/prose'
import { onScreen } from '@yaks/render/screen'
import { MarkdownInline } from '@yaks/markdown'
import { Card, Dot, More, Popover, Rows } from '@yaks/ui/parts'
import {
  type Aside,
  going,
  type HelperLine,
  type Standing,
  word,
  type WorkLine,
} from './now.ts'

// How each stands beside its title: a pip whose shape says it.
let MARK: Record<Standing, string[]> = {
  running: ['active'],
  waiting: ['ring', 'caution'],
  done: ['check', 'positive'],
  failed: ['cross', 'negative'],
  stopped: ['dashed'],
}

/** How a piece of work stands as a pip beside its title, whose shape says
 * it, and its word to a screen reader. */
export let Mark = ({ standing }: { standing: Standing }): ReactNode =>
  h(Dot, { mod: MARK[standing], role: 'img', 'aria-label': word(standing) })

/** A piece of work as a row, wherever it is drawn: a pip saying how it
 * stands (its word for a screen reader) beside its title in a line, the row
 * opening its page, over what `about` says of it first and, while it works,
 * its step and how long it has taken, or once it ended, how long ago, and
 * its model (and machine, off yaks.app); then what it came to (its recap),
 * or with `fold` (the Helpers box) under a `More`
 * fold, closed unless `open`. The page puts a newer drawing of a helper in
 * place of each by its session (`[data-help]`). */
export let Work = (
  { work: x, about = [], now, fold = false, open = false, report, more: attrs }:
    {
      work: WorkLine
      /** attributes the list it stands in gives its row */
      more?: Record<string, string>
      about?: ReactNode[]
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
      ...attrs,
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
      h(Rows.Name, { mod: 'line' }, ...title),
      h(
        Rows.Meta,
        null,
        ...[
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
 * what it came to. The same drawing is the web page's and the iOS app's. */
export let Helping = (
  { work, now }: { work: HelperLine; now?: number },
): ReactNode =>
  h(Card, null, h(Rows, null, h(Work, { work, now, report: work.report })))

/** The aside's own cards: a helper's row on its page, then the helpers. The
 * page draws them again as the work goes. */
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
          purpose: 'Work handed to helpers and how it is progressing.',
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

/** A helper's own row on its own page, which opens nowhere: it is there. */
export let Self = (
  { self, now }: { self: HelperLine; now?: number },
): ReactNode => h(Work, { work: { ...self, href: undefined }, now })
