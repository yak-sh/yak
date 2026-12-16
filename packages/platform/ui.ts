/** The platform's panes in its kit and style guide. Examples use the same
 * views as the pill, with sample rows in place of a person's account. */
import { cloneElement, createElement as h, type ReactElement } from 'react'
import type { Kit } from '@yaks/ui'
import { beside } from '@yaks/ui/parts'
import { Sidecar } from '@yaks/ui/Sidecar'
import type { Befriended } from './account-rows.ts'
import { dock } from './friends-dock-view.ts'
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

let view = { person: 'me', apex: 'yaks.app' }
let link = 'https://yaks.app/i/k7q2m'
let friends: Befriended[] = [
  {
    person: 'ada',
    name: 'Ada Lovelace',
    shared: [],
    seen: { state: 'online', activity: 'active', spaces: [], apps: [] },
  },
  {
    person: 'bo',
    name: 'Bo Peterson',
    shared: [],
    seen: { state: 'away', activity: 'away', spaces: [], apps: [] },
  },
  { person: 'di', name: 'Di Okafor', shared: [], asking: true },
]

export let kits: Record<string, Kit> = {
  platform: {
    Friends: {
      Component: dock,
      css: here('./Friends.css'),
      description: 'Search friends, open a conversation or invite a friend.',
      sheet: () => ({}),
      specimens: () => [
        [
          'Friends, search, add and close',
          shown(dock(view, friends), 'guide-friends'),
        ],
      ],
    },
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
