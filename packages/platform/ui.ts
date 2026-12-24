/** The platform's panes in its kit and style guide. Examples use the same
 * views as the pill, with sample rows in place of a person's account. */
import { cloneElement, createElement as h, type ReactElement } from 'react'
import type { Kit } from '@yaks/ui'
import { beside } from '@yaks/ui/parts'
import { Sidecar } from '@yaks/ui/Sidecar'
import type { Befriended } from './account-rows.ts'
import { dock } from './friends-dock-view.ts'
import { invitePane } from './invite-view.ts'
import { card, UpdateCard } from '@yaks/dashboard/updates-view'
import type { Update } from './update-rows.ts'
import { cards } from './update-cards.ts'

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

// One of yaks.app's own cards, in a space of its own.
let offered = (eid: string, more: Partial<Update>) =>
  card(
    {
      ...cards,
      space: { eid: 'guide-space', slug: 'bakery', operator: 'Elihu' },
      apex: 'yaks.app',
      mint: () => eid,
      times: { now: Date.parse('2026-11-03T11:30:00Z'), timeZone: 'UTC' },
    },
    {
      eid,
      at: '2026-11-03T09:30:00Z',
      needs: true,
      unread: false,
      dismissed: false,
      words: '',
      ...more,
    },
    [],
  )

export let kits: Record<string, Kit> = {
  platform: {
    Offer: {
      Component: UpdateCard,
      css: here('./Offer.css'),
      description:
        "yaks.app's own Updates: a friend request, a friend's messages, an app offered and a proposed change.",
      sheet: () => ({}),
      specimens: () => [
        [
          'A friend request',
          offered('guide-friend', {
            subject: 'Friend request',
            words: 'Ada Lovelace asks to be your friend.',
            friend: { person: 'ada', suggested: false },
          }),
        ],
        [
          'A friend’s message',
          offered('guide-message', {
            needs: false,
            subject: 'Message from Bo',
            message: {
              friend: 'bo',
              name: 'Bo Peterson',
              said: [{
                eid: 'guide-said',
                from: 'bo',
                to: 'me',
                words: 'Are the Saturday loaves still on?',
                read: false,
                operator: false,
                at: '2026-11-03T09:30:00Z',
              }],
            },
          }),
        ],
        [
          'An app offered',
          offered('guide-app', {
            subject: 'Recipe box',
            words: 'Ada Lovelace offers you the Recipe box app.',
            transfer: { editor: true },
          }),
        ],
        [
          'A proposed change',
          offered('guide-proposal', {
            subject: 'Church site proposal',
            words: 'Update the welcome heading.',
            proposal: {
              files: [{
                path: 'index.html',
                content: '<h1>Sunday service</h1>',
              }],
              canPublish: true,
            },
          }),
        ],
      ],
    },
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
