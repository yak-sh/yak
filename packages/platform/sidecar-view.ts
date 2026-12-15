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
import { createElement as h } from 'react'
import { feedbackPane, feedbackTab } from '@yaks/feedback/sidecar-view'
import { Sidecar, yak } from '@yaks/ui/Sidecar'
import { setupPane, setupTab } from './blockers-view.ts'
import {
  dock,
  dockToasts,
  type DockView,
  friendsTab,
} from './friends-dock-view.ts'
import { invitePane, inviteTab } from './invite-view.ts'

/** The side-car's element. */
export let SIDECAR = 'sidecar'

/** The yak, as yaks.app serves it. */
export let YAK = '/yak.webp'

/** The side-car for `friends`' person, its panes shut and its rows not in
 * yet. */
export let sidecarView = (friends: DockView) =>
  h(
    Sidecar,
    { id: SIDECAR, 'data-kept': '' },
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
      yak(YAK),
      h(
        Sidecar.Pill,
        { role: 'tablist', 'aria-label': 'yaks.app' },
        setupTab(),
        friendsTab(),
        inviteTab(),
        feedbackTab(),
      ),
    ),
  )
