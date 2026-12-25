/** The invite pane in its kit and style guide, as the sidecar draws it. */
import { cloneElement, createElement as h, type ReactElement } from 'react'
import type { Kit } from '@yaks/ui'
import { beside } from '@yaks/ui/parts'
import { Sidecar } from '@yaks/ui/Sidecar'
import { invitePane } from './invite-view.ts'

let here = beside(import.meta.url)
let shown = (
  pane: ReactElement<Record<string, unknown>>,
  id?: string,
) =>
  h(
    Sidecar,
    { mod: 'held', 'data-open': pane.props['data-pane'] },
    h(Sidecar.Panes, null, id ? cloneElement(pane, { id }) : pane),
  )

let link = 'https://yaks.app/i/k7q2m'

export let kits: Record<string, Kit> = {
  member: {
    Invite: {
      Component: invitePane,
      css: here('./Invite.css'),
      description: 'Invite by email or phone, copy a link or show a QR code.',
      sheet: () => ({
        Invite_Link: { row: true, spaced: true },
        Invite_Details: { col: true, gap: true },
      }),
      specimens: () => [
        ['Invite a friend', shown(invitePane({ link }))],
        [
          'Invite a friend, sharing available',
          shown(invitePane({ link, share: true }), 'guide-share'),
        ],
      ],
    },
  },
}
