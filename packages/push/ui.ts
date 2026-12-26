// The `@yaks/push/ui` facet: this browser's own line on a card of alerts,
// drawn from the kit's parts. The server cannot know whether the browser
// reading the page allowed notifications, so it is drawn hidden, and the
// page's script fills it in from `device` (./browser.ts).
import { createElement as h, type JSX } from 'react'
import { Button, Card, ErrorNotice } from '@yaks/ui/parts'

/** Whether this browser shows notifications, and the button that turns them
 * on: `[data-push-device]` holds `[data-push-status]`, what is said of it, and
 * `[data-push-connect]`, the button. */
export let PushDevice = (): JSX.Element =>
  h(
    Card.Actions,
    { hidden: true, 'data-push-device': '' },
    h('span', { 'data-push-status': '', role: 'status' }),
    h(Button, { type: 'button', 'data-push-connect': '' }),
    h(ErrorNotice, null),
  )
