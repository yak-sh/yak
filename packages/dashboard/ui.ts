/** The dashboard's kit and its specimens, the browser-safe ./ui plugin facet.
 * @module */
import { createElement as h } from 'react'
// @ts-types="@yaks/ui/lucide"
import Bell from 'lucide/dist/esm/icons/bell.mjs'
// @ts-types="@yaks/ui/lucide"
import Bot from 'lucide/dist/esm/icons/bot.mjs'
// @ts-types="@yaks/ui/lucide"
import LogOut from 'lucide/dist/esm/icons/log-out.mjs'
import type { Kit } from '@yaks/ui'
import { beside, Icon } from '@yaks/ui/parts'
import { Sidebar } from './Sidebar.ts'
import { card, UpdateCard } from './updates-view.ts'
import type { Update } from './update-rows.ts'
import type { Update as Offered } from './offer-rows.ts'
import { cards as offers } from './update-cards.ts'
import { views } from './views.ts'

let here = beside(import.meta.url)

let shown = (id: string, collapsed: boolean) =>
  h(
    'div',
    { className: 'Sidebar_Stage' },
    h(Sidebar, {
      id,
      brand: { mark: h(Icon, { of: Bot }), name: 'Workspace' },
      home: `#${id}`,
      label: 'Example menu',
      fold: { collapsed, back: `#${id}`, action: `#${id}` },
      sections: [{
        id: `${id}-places`,
        label: 'Places',
        heading: true,
        items: [
          { href: `#${id}`, label: 'Updates', icon: Bell, current: true },
          {
            href: `#${id}-places`,
            label: 'A team whose name is longer than the side is wide',
            icon: Bot,
            across: { slug: 'team', count: 3 },
          },
          { href: `#${id}-empty`, label: 'Lists', icon: Bot, count: 12 },
        ],
      }, {
        id: `${id}-empty`,
        label: 'Apps',
        heading: true,
        items: [],
        empty: 'No apps yet.',
      }],
      footer: [{
        id: `${id}-account`,
        label: 'Account',
        items: [{ href: `#${id}`, label: 'Sign out', icon: LogOut }],
      }],
    }),
  )

// One sample card, in a space of its own, its links going nowhere.
let drawn = (eid: string, more: Partial<Update>) =>
  card(
    {
      kinds: views,
      paths: { updates: () => '#', chat: () => '#', entity: () => '#' },
      space: { eid: 'guide-space', slug: 'bakery', operator: 'Elihu' },
      apex: 'yaks.app',
      mint: () => eid,
      times: { now: Date.parse('2026-11-03T11:30:00Z'), timeZone: 'UTC' },
    },
    {
      eid,
      at: '2026-11-03T09:30:00Z',
      needs: false,
      unread: false,
      dismissed: false,
      words: '',
      ...more,
    },
    [],
  )

// One of yaks.app's own cards, in a space of its own.
let offered = (eid: string, more: Partial<Offered>) =>
  card(
    {
      ...offers,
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
  dashboard: {
    Sidebar: {
      Component: Sidebar,
      css: here('./Sidebar.css'),
      description:
        'The side of a signed-in app: its brand, places and fold to a rail. A layer under the page on a phone.',
      sheet: () => ({
        Sidebar: { col: true, width: 24, border: 'Shell_Edge' },
        Sidebar_Brand: { block: true, bold: true, gap: true },
        Sidebar_Close: { hidden: true },
        Sidebar_Paper: { col: true, gap: true },
      }),
      native: (c) => ({
        Sidebar_Paper: { gap: 14, paddingHorizontal: 10, paddingVertical: 12 },
        Sidebar_Top: { flexDirection: 'row', paddingHorizontal: 10 },
        Sidebar_Brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
        Sidebar_Mark: { width: 36, height: 36, borderRadius: 0 },
        Sidebar_Label: {
          display: 'flex',
          color: c.text,
          fontSize: 18,
          fontWeight: '800',
        },
        Sidebar_Close: { display: 'none' },
        Sidebar_Space: {
          gap: 12,
          paddingVertical: 8,
          borderRadius: 14,
          backgroundColor: c.bg,
        },
        Sidebar_Whose: { paddingHorizontal: 8 },
        Sidebar_Section: { gap: 4 },
        Sidebar_Heading: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        },
        Sidebar_Group: {
          marginLeft: 10,
          color: c.muted,
          fontSize: 13,
          fontWeight: '800',
        },
        Sidebar_All: {
          minHeight: 36,
          paddingVertical: 6,
          paddingHorizontal: 12,
          borderWidth: 0,
        },
        Sidebar_None: { marginHorizontal: 10, color: c.muted, fontSize: 14 },
        Sidebar_Person: { borderRadius: 12 },
        Sidebar_Icon: {
          display: 'flex',
          width: 24,
          height: 24,
          borderRadius: 6,
          overflow: 'hidden',
        },
        AppMark_Image: { width: 24, height: 24, borderRadius: 6 },
        Sidebar_Foot: { gap: 10 },
      }),
      specimens: () => [
        ['Sidebar', shown('guide-sidebar', false)],
        ['Sidebar-rail', shown('guide-sidebar-rail', true)],
      ],
    },
    Update: {
      Component: UpdateCard,
      css: here('./Update.css'),
      description:
        'One thing for a person to read or answer: a notice, a question with its choices or a task.',
      sheet: () => ({}),
      native: (c) => ({
        Update_Words: { fontSize: 17 },
        Update_Meta: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          color: c.muted,
          fontSize: 14,
        },
        Update_Needs: { color: c.heading },
        Update_Choices: { gap: 6, color: c.muted, fontSize: 15 },
        'Update_Choices-shown': { gap: 20 },
        Update_Choice: { gap: 8 },
        Update_Picture: { width: '100%', height: 'auto', aspectRatio: 1.4 },
        Update_Prose: { gap: 8 },
        // A draft is opened by its link; a frame is a browser's.
        Update_Frame: { display: 'none' },
        Update_Form: { gap: 8 },
        Update_Status: { color: c.muted, fontSize: 14 },
        // A box of its own, so what follows it on the line stands apart.
        Update_Where: {
          display: 'flex',
          flexShrink: 1,
          color: c.accent,
          fontSize: 14,
        },
      }),
      specimens: () => [
        [
          'A new notice',
          drawn('guide-notice', {
            unread: true,
            subject: 'The order form takes pickup times',
            quote: 'Can people pick when they collect?',
            words: 'They can now. Pickup runs **Friday and Saturday**.',
          }),
        ],
        [
          'A question',
          drawn('guide-question', {
            needs: true,
            words: 'Which day should the Saturday loaves close for orders?',
            recommended: 'Thursday',
            choices: [
              { label: 'Wednesday', description: 'Time to buy flour.' },
              { label: 'Thursday', description: 'More orders come in.' },
            ],
          }),
        ],
        [
          'A question with a long choice',
          drawn('guide-long-choice', {
            needs: true,
            words: 'When should orders close?',
            choices: [
              {
                label: 'Thursday, after the evening market has closed',
                description: 'One day is left to bake.',
              },
              { label: 'Wednesday', description: 'Time to buy flour.' },
            ],
          }),
        ],
        [
          'A task',
          drawn('guide-task', {
            needs: true,
            subject: 'Order the flour',
            words: 'Two sacks of rye.',
            task: true,
            deadline: '2026-11-06T00:00:00Z',
            blocks: ['Bake Saturday', 'Open the stall'],
          }),
        ],
      ],
    },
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
              name: 'Bo Ashcombe',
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
  },
}
