import { cloneElement, createElement as h, type ReactElement } from 'react'
import type { Kit } from '@yaks/ui'
import { beside } from '@yaks/ui/parts'
import { Sidecar } from '@yaks/ui/Sidecar'
import type { Befriended } from '@yaks/dashboard/account-rows'
import { dock } from './friends-dock-view.ts'

let here = beside(import.meta.url)
let shown = (pane: ReactElement<Record<string, unknown>>, id?: string) =>
  h(
    Sidecar,
    { mod: 'held', 'data-open': pane.props['data-pane'] },
    h(Sidecar.Panes, null, id ? cloneElement(pane, { id }) : pane),
  )

let view = { person: 'me', apex: 'yaks.app' }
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
  friends: {
    Friends: {
      Component: dock,
      css: here('./Friends.css'),
      description: 'Search friends, open a conversation or invite a friend.',
      sheet: () => ({}),
      specimens: () => [
        [
          'Friends, search, add and close',
          shown(
            dock(view, friends) as ReactElement<Record<string, unknown>>,
            'guide-friends',
          ),
        ],
      ],
    },
  },
}
