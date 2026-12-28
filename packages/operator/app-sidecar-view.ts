import type { ReactElement } from 'react'
/**
 * yaks.app's side-car as an app's page wears it (./app-sidecar.ts), drawn
 * from the kit once, as the deploy builds it: its markup (@yaks/ui
 * `Sidecar`, holding the edit tab, the person's friends, the gift tab that
 * adds one and the Operator's chat) and its look,
 * the person's skin and the parts it holds, scoped to the shadow root
 * it stands in so the app's own sheets and its never meet.
 *
 * @module
 */
import { cloneElement, createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { feedbackPane, feedbackTab } from '@yaks/feedback/sidecar-view'
import { Icon } from '@yaks/ui/Icon'
import { item, pane, Sidecar, yak } from '@yaks/ui/Sidecar'
// @ts-types="@yaks/ui/lucide"
import grid from 'lucide/dist/esm/icons/layout-grid.mjs'
// @ts-types="@yaks/ui/lucide"
import pencil from 'lucide/dist/esm/icons/pencil.mjs'
// @ts-types="@yaks/ui/lucide"
import message from 'lucide/dist/esm/icons/message-circle.mjs'
import { kit, stylesheet } from '@yaks/ui'
import { kitAssets, productSkin } from '@yaks/identity/skin-assets'
import { translationNote } from '@yaks/serving/edit-note'
import { CHAT } from './operator-corner.ts'
import { DOCK, FRIENDS_TAB, friendsTab } from '@yaks/friends/friends-dock-view'
import { INVITE_TAB } from '@yaks/dashboard/site-nav'
import { HOME } from '@yaks/dashboard/way-home'
import { inviteTab } from '@yaks/member/invite-view'
import { EDIT } from './app-sidecar.ts'

// The way back to the space's Dashboard, shown where the app was opened from
// it in a home-screen window (@yaks/dashboard/way-home).
let homeTab = () =>
  cloneElement(
    item({ name: HOME, label: 'Dashboard', face: h(Icon, { of: grid }) }),
    { hidden: true },
  )

/** The side-car an app's page holds: the edit tab, the friends tab, the
 * gift tab, the Operator's chat, and their panes, shut. Friends and the
 * gift share one pane, as yaks.app's one frame of the person's friends
 * holds both the dock and the invite (@yaks/platform/friends-corner). The yak's
 * picture is the platform's, which the page names when it draws it. */
export let appSidecarView = (): ReactElement =>
  h(
    Sidecar,
    { mod: 'held' },
    h(
      Sidecar.Panes,
      null,
      h(
        Sidecar.Pane,
        {
          id: pane(EDIT),
          role: 'tabpanel',
          hidden: true,
          'aria-label': 'Edit mode',
          'data-pane': EDIT,
          'data-keep-open': '',
        },
        h(Sidecar.Head, { title: 'Edit mode' }),
        h(Sidecar.Edit, null),
      ),
      h(Sidecar.Pane, {
        id: DOCK,
        role: 'tabpanel',
        hidden: true,
        'aria-label': 'Friends',
        'data-pane': `${FRIENDS_TAB} ${INVITE_TAB}`,
        'data-first-field': 'iframe[data-pane-ready]',
      }),
      h(Sidecar.Pane, {
        id: pane(CHAT),
        mod: 'tall',
        role: 'tabpanel',
        hidden: true,
        'aria-label': 'Chat with the Operator',
        'data-pane': CHAT,
        'data-first-field': 'iframe[data-pane-ready]',
      }),
    ),
    translationNote(),
    h(
      Sidecar.Bar,
      null,
      h(
        Sidecar.Pill,
        { role: 'tablist', 'aria-label': 'yaks.app' },
        homeTab(),
        item({
          name: EDIT,
          label: "Edit this page's words",
          face: h(Icon, { of: pencil }),
        }),
        friendsTab(),
        inviteTab(FRIENDS_TAB),
        item({
          name: CHAT,
          label: 'Chat with the Operator',
          face: h(Icon, { of: message }),
          waits: h(Sidecar.Unread, { hidden: true }),
        }),
      ),
      yak(),
    ),
  )

/** The feedback pill has a fold control when used by a signed-in visitor. */
let visitor = (): ReactElement =>
  h(
    Sidecar,
    { mod: 'held' },
    h(Sidecar.Panes, null, feedbackPane()),
    h(
      Sidecar.Bar,
      null,
      h(
        Sidecar.Pill,
        { role: 'tablist', 'aria-label': 'Support' },
        homeTab(),
        feedbackTab(),
      ),
      h(
        'template',
        { 'data-sidecar-yak': '' },
        yak('https://yaks.app/yak.webp'),
      ),
    ),
  )

// The look's own: the shadow root's host stands apart from the app's
// sheets, over everything the app draws, and the frames of friends and the
// chat fill their panes.
let OWN = `
:host {
  all: initial !important;
  color-scheme: light dark !important;
  visibility: inherit !important;
  display: block !important;
  pointer-events: none !important;
}
.Sidecar {
  z-index: 2147483647;
}
.Sidecar_Panes {
  position: absolute;
  max-width: none;
  inset: var(--yaks-corner-panel, auto 0 calc(100% + .75rem) auto);
}
.Sidecar_Pane > iframe {
  display: block;
  width: 100%;
  border: 0;
  border-radius: inherit;
  background: var(--card);
}
`

/** The parts the side-car holds, and what edit mode puts in it. */
let WORN = [
  'Surface',
  'Button',
  'Field',
  'More',
  'Badge',
  'Dot',
  'Icon',
  'IconButton',
  'Card',
  'Identity',
  'Overlay',
  'Sidecar',
  'Tip',
  'Dock',
  'Composer',
  'Form',
  'ErrorNotice',
  'Notice',
  'Drop',
  'Transcript',
  'Time',
  'Check',
]

/** The chosen skin and the parts it holds, every sheet's `:root` the shadow
 * root's host. */
export let appSidecarCss = async (name?: string): Promise<string> =>
  kitAssets()(
    await stylesheet({
      kits: { base: Object.fromEntries(WORN.map((name) => [name, kit[name]])) },
      ...productSkin(name),
    }) + OWN,
  )
    .replaceAll(':where(:root)', ':where(:host)')
    .replaceAll(':root', ':host')

/** The markup and the look, as the deploy writes them beside the side-car's
 * script. */
export let appSidecarLook = async (
  name?: string,
  guest = false,
): Promise<{ html: string; css: string }> => ({
  html: renderToStaticMarkup(guest ? visitor() : appSidecarView()),
  css: await appSidecarCss(name),
})
