// The pane at the right of the Operator's page (./talk-page.ts) and the summary
// its button in the bar wears where the pane is put away. What they hold is
// @yaks/session's: what the conversation is doing (`now`) and its helpers'
// rows (`ui`). The page draws them again as the work goes
// (./operator-aside-browser.ts).
import { createElement as h, Fragment, type ReactNode } from 'react'
import {
  Card,
  Dot,
  el,
  Popover,
  Rows,
  StepLabel,
  withContents,
} from '@yaks/ui/parts'
import { type Aside as Doing, glanceOf } from '@yaks/session/now'
import { Self } from '@yaks/session/ui'
import { type ActiveWork, inOrderOfWork } from './operator-tool-work.ts'

export type OperatorAside = Doing & { active?: ActiveWork }

export let workGlance = (
  { active, helpers: _, ...aside }: OperatorAside,
): ReturnType<typeof glanceOf> => {
  let count = Object.values(active ?? {}).flat().length
  if (!count) return glanceOf({ ...aside, helpers: [] })
  return {
    dots: Array.from({ length: Math.min(count, 3) }, () => 'active'),
    more: Math.max(0, count - 3),
    label: `${count} ${count == 1 ? 'step' : 'steps'} in progress`,
  }
}

export let WorkingOn = (
  { aside, now }: { aside: OperatorAside; now: number },
): ReactNode => {
  let work = inOrderOfWork(Object.values(aside.active ?? {}).flat())
  return h(
    Fragment,
    {},
    aside.self &&
      h(
        Card,
        { 'data-self': '' },
        h(Rows, {}, h(Self, { self: aside.self, now })),
      ),
    work.length
      ? h(
        Card,
        { title: 'Working on', 'data-working-on': '' },
        h(
          Rows,
          {},
          work.map((item) =>
            h(
              Rows.Item,
              { key: item.id },
              h(StepLabel, { icon: item.icon }, item.label),
            )
          ),
        ),
      )
      : null,
  )
}

/** The summary the bar's button to the aside wears (yaks.app's frame.ts `Aside`'s
 * `mark`) where the aside is put away: dots and "+N" after the icon. Its
 * `data-label` describes the activity to screen readers. */
export let Glance = ({ aside }: { aside: OperatorAside }): ReactNode => {
  let { dots, more } = workGlance(aside)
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

/** Current tool work and contact options. A helper's own page keeps its status. */
export let Aside = (
  { aside, now, reach }: {
    aside: OperatorAside
    now: number
    reach?: ReactNode
  },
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
      h(WorkingOn, { aside, now }),
    ),
    reach,
  )
