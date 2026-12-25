/**
 * yaks.app's side-car on a signed-in person's own pages (@yaks/ui
 * `Sidecar`): the Setup tab and pane for a space whose owner has steps left
 * (./blockers-view.ts), the friends tab and pane (./friends-dock-view.ts),
 * and the gift tab and its pane, the person's invite (./invite-view.ts),
 * with the yak beside them. It is the tab's, not a page's: a swap leaves it
 * as it stands (@yaks/ui/navigate `KEPT`), and each page's scripts draw
 * into it, the page's slot naming the space whose steps it shows.
 *
 * @module
 */
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import { feedbackPane, feedbackTab } from '@yaks/feedback/sidecar-view'
import { Sidecar, yak } from '@yaks/ui/Sidecar'
import { FIRST_PAINT } from '@yaks/ui/navigate'
import {
  type SidecarFold,
  sidecarFoldAttrs,
  sidecarFoldScript,
} from '@yaks/ux/sidecar-fold'
import {
  blockersSlot,
  setupPane,
  setupTab,
} from '@yaks/connections/blockers-view'
import {
  dock,
  dockToasts,
  type DockView,
  friendsTab,
} from './friends-dock-view.ts'
import { invitePane, inviteTab } from '@yaks/member/invite-view'
import { ACCOUNT_SIDECAR_FOLD } from '@yaks/platform/names'
import { SIDECAR } from '@yaks/platform/names'

/** The yak, as yaks.app serves it. */
export let YAK = '/yak.webp'

/** The side-car for `friends`' person, its panes shut and its rows not in
 * yet. */
export let sidecarView = (
  friends: DockView,
  fold: SidecarFold = { tucked: false },
): ReactElement =>
  h(
    Sidecar,
    {
      id: SIDECAR,
      'data-kept': '',
      'data-tucked': fold.tucked ? '' : undefined,
      ...sidecarFoldAttrs(friends.person, fold, ACCOUNT_SIDECAR_FOLD),
    },
    h(
      Sidecar.Panes,
      null,
      setupPane(),
      dock(friends),
      invitePane(),
      feedbackPane(),
    ),
    dockToasts(),
    h(
      Sidecar.Bar,
      null,
      h(
        Sidecar.Pill,
        { role: 'tablist', 'aria-label': 'yaks.app' },
        setupTab(),
        friendsTab(),
        inviteTab(),
        feedbackTab(),
      ),
      yak(YAK, undefined, fold.tucked),
    ),
    h('script', {
      [FIRST_PAINT]: '',
      dangerouslySetInnerHTML: { __html: sidecarFoldScript() },
    }),
  )

/** What stands over a signed-in person's page at the window's corner: their
 * side-car, and on a page of a space the slot naming whose setup steps it
 * shows (@yaks/dashboard/frame `corner`). */
export let corner = (at: {
  person: string
  apex: string
  fold?: SidecarFold
  /** the space the page is of, by its eid and its address */
  space?: { eid: string; slug: string; title?: string }
}): ReactNode[] => [
  at.space
    ? blockersSlot({
      space: at.space.eid,
      slug: at.space.slug,
      ...at.space.title ? { title: at.space.title } : {},
      person: at.person,
    })
    : null,
  sidecarView({ person: at.person, apex: at.apex }, at.fold),
]
