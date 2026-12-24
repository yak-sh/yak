/**
 * The friends dock's page framed in an app's side-car (./friends-pane.ts):
 * a side-car of its own holding the dock's pane (./friends-dock-view.ts)
 * and the invite's (./invite-view.ts), the open one filling the frame, and
 * their tabs, out of sight, the friends tab wearing the face the dock draws
 * for the app's page to show. A person yaks.app does not know here is asked
 * to sign in.
 *
 * @module
 */
import { createElement as h, type ReactElement } from 'react'
import { Sidecar } from '@yaks/ui/Sidecar'
import { dock, type DockView, friendsTab } from './friends-dock-view.ts'
import { invitePane, inviteTab } from '@yaks/platform/invite-view'

/** The class the page's body wears. */
export let FRIENDS_PANE_LAYOUT = 'FriendsPane'

/** The page's markup for `view`'s person, or the ask to sign in at `login`
 * for nobody. */
export let friendsPaneView = (
  view: DockView | null,
  login: string,
): ReactElement<{ className: string }> | ReactElement =>
  view
    ? h(
      Sidecar,
      { mod: 'held', 'data-focus': 'parent' },
      h(Sidecar.Panes, null, dock(view), invitePane()),
      h(
        Sidecar.Bar,
        { hidden: true },
        h(
          Sidecar.Pill,
          { role: 'tablist', 'aria-label': 'yaks.app' },
          friendsTab(),
          inviteTab(),
        ),
      ),
    )
    : h(
      'p',
      { className: 'FriendsPane_Out' },
      h('a', { href: login, target: '_top' }, 'Sign in to yaks.app'),
      ' to see your friends here.',
    )

/** The page's own look: the pane is the frame's whole, as tall as what it
 * holds while it lists friends (the app's page sizes the frame to it), and
 * the page's height while a conversation is open; the side-car moves its
 * pane in, so the frame's draws at once. */
export let friendsPaneCss = `
html, body.FriendsPane { margin: 0; padding: 0; background: var(--card); }
body.FriendsPane { place-items: stretch; }
.FriendsPane_Main { display: contents; }
.FriendsPane .Sidecar { position: static; display: block; }
.FriendsPane .Sidecar_Panes { display: block; width: 100%; }
.FriendsPane .Sidecar_Pane {
  max-height: none;
  animation: none;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}
.FriendsPane .Sidecar_Pane::before, .FriendsPane .Sidecar_Pane::after { content: none; }
.FriendsPane .Sidecar_Pane-tall { height: 100dvh; }
.FriendsPane .Sidecar_Bar[hidden] { display: none; }
.FriendsPane_Out { margin: 0; padding: 1rem; font: var(--size)/1.4 var(--font); color: var(--text); }
`
