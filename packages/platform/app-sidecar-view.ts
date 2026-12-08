/**
 * yaks.app's side-car as an app's page wears it (./app-sidecar.ts), drawn
 * from the kit once, as the deploy builds it: its markup (@yaks/ui
 * `Sidecar`, holding the edit tab and the Operator's chat) and its look,
 * yaks.app's linen theme and the parts it holds, scoped to the shadow root
 * it stands in so the app's own sheets and its never meet.
 *
 * @module
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Icon } from '@yaks/ui/Icon'
import { item, pane, Sidecar, yak } from '@yaks/ui/Sidecar'
// @ts-types="@yaks/ui/lucide"
import pencil from 'lucide/dist/esm/icons/pencil.mjs'
// @ts-types="@yaks/ui/lucide"
import message from 'lucide/dist/esm/icons/message-circle.mjs'
import { kit, linen, stylesheet } from '@yaks/ui'
import { CHAT } from './operator-corner.ts'
import { EDIT } from './app-sidecar.ts'

/** The side-car an app's page holds: the edit tab, the Operator's chat
 * nearest the yak, and the chat's pane, shut. The yak's picture is the
 * platform's, which the page names when it draws it. */
export let appSidecarView = () =>
  h(
    Sidecar,
    { mod: 'held' },
    h(
      Sidecar.Panes,
      null,
      h(Sidecar.Pane, {
        id: pane(CHAT),
        mod: 'tall',
        role: 'tabpanel',
        hidden: true,
        'aria-label': 'Chat with the Operator',
        'data-pane': CHAT,
      }),
    ),
    h(
      Sidecar.Bar,
      null,
      yak(),
      h(
        Sidecar.Pill,
        { role: 'tablist', 'aria-label': 'yaks.app' },
        item({
          name: EDIT,
          label: "Edit this page's words",
          face: h(Icon, { of: pencil }),
          mode: true,
        }),
        item({
          name: CHAT,
          label: 'Chat with the Operator',
          face: h(Icon, { of: message }),
          waits: h(Sidecar.Unread, { hidden: true }),
        }),
        h(Sidecar.Edit, { role: 'group', 'aria-label': 'Edit mode' }),
      ),
    ),
  )

// The look's own: the shadow root's host stands apart from the app's
// sheets, over everything the app draws, and the chat's frame fills its
// pane.
let OWN = `
:host {
  all: initial !important;
  display: block !important;
  pointer-events: none !important;
}
.Sidecar {
  z-index: 2147483647;
}
.Sidecar_Pane > iframe {
  display: block;
  flex: 1;
  width: 100%;
  min-height: 0;
  border: 0;
  border-radius: inherit;
  background: var(--card);
}
`

/** The parts the side-car holds, and what edit mode puts in it. */
let WORN = ['Surface', 'Button', 'Field', 'Badge', 'Dot', 'Icon', 'Sidecar']

/** The look: linen and the parts it holds, every sheet's `:root` the shadow
 * root's host. */
export let appSidecarCss = async () =>
  ((await stylesheet({
    kits: { base: Object.fromEntries(WORN.map((name) => [name, kit[name]])) },
    theme: linen,
  })) + OWN)
    .replaceAll(':where(:root)', ':host')
    .replaceAll(':root', ':host')

/** The markup and the look, as the deploy writes them beside the side-car's
 * script. */
export let appSidecarLook = async () => ({
  html: renderToStaticMarkup(appSidecarView()),
  css: await appSidecarCss(),
})
