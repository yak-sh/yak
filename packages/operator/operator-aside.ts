// The pane at the right of the Operator's page (./talk-page.ts) and the summary
// its button in the bar wears where the pane is put away. What they hold is
// @yaks/session's: what the conversation is doing (`now`) and its helpers'
// rows (`ui`). The page draws them again as the work goes
// (./operator-aside-browser.ts).
import { createElement as h, type ReactNode } from 'react'
import { Dot, el, Popover, withContents } from '@yaks/ui/parts'
import { type Aside as Doing, glanceOf } from '@yaks/session/now'
import { Happening } from '@yaks/session/ui'

/** The summary the bar's button to the aside wears (yaks.app's frame.ts `Aside`'s
 * `mark`) where the aside is put away: dots and "+N" after the icon. Its
 * `data-label` describes the activity to screen readers. */
export let Glance = ({ aside }: { aside: Doing }): ReactNode => {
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

/** The aside: on a helper's page the helper's own row (`self`), which says
 * how it stands, when it began or ended, what it came to and its model;
 * then Helpers once a helper was started, and below them `reach`, the ways
 * to reach the Operator (yaks.app's operator-ways.ts). The turn under way is said once,
 * under the conversation's lines (operator-talk.ts `Talk`), never here too.
 * Hidden while no helper was started and there is nothing below them. */
export let Aside = (
  { aside, now, reach }: { aside: Doing; now: number; reach?: ReactNode },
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
