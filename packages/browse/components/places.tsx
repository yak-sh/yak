/** @jsxImportSource react */
// The app's sidebar, @yaks/dashboard's, drawn from the places offered to it:
// home, what packages pin under it, New, each destination and the schema,
// the one you are on lit. Search is the line above them. Every line is a
// plain link; on a phone the page slides aside to uncover the side (`#menu`),
// and going anywhere slides it back.
import {
  type DragEvent as Drag,
  type MouseEvent as Press,
  useRef,
  useState,
} from 'react'
import type { Item } from '@yaks/dashboard/places'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { Button, Shell } from '@yaks/ui'
import { Icon as Glyph } from '@yaks/ui/Icon'
import { useObserved } from '@yaks/ux'
// @ts-types="@yaks/ui/lucide"
import House from 'lucide/dist/esm/icons/house.mjs'
// @ts-types="@yaks/ui/lucide"
import MenuIcon from 'lucide/dist/esm/icons/menu.mjs'
// @ts-types="@yaks/ui/lucide"
import SearchIcon from 'lucide/dist/esm/icons/search.mjs'
// @ts-types="@yaks/ui/lucide"
import SquareCheck from 'lucide/dist/esm/icons/square-check.mjs'
import { hosting, localPath, pagePath, webOrigin } from '../hosting.ts'
import {
  destinationPath,
  destinations,
  placeAt,
  places,
} from '../navigation.ts'
import { owner, searchOpen } from '../live.ts'
import { sessionQueries } from '../sessions.ts'
import { vocab } from '../types.ts'
import { droppedSearch } from '../boards.ts'
import { useDerived } from './read.ts'
import { follow, route } from './nav.tsx'
import {
  asideOffer,
  destinationOffers,
  homeOffer,
  pinnedOffers,
} from './offers.ts'
import { inspectIo, Waiting } from './inspect.tsx'
import { save } from './views/Results.tsx'

/** Every destination this host offers, in the sidebar's order. */
export let allDestinations = (): Item[] =>
  destinations(
    vocab,
    sessionQueries(vocab).all,
    destinationOffers(),
  )

/** The sidebar's lines. Home is the page a package offers the owner, or the
 * host's own list where none does. */
export let allPlaces = (): Item[] => {
  let home = homeOffer()
  return places(
    home
      ? { href: '/', label: home.label, icon: home.icon }
      : { href: '/', label: 'Home', icon: House },
    allDestinations(),
    !!vocab.comp('_namespace'),
    !!vocab.comp('secret') && !hosting().readOnly,
    !hosting().readOnly,
  )
}

/** What the page at `at` is called when no entity names it. */
export let titleAt = (at: string): Item | undefined => {
  let place = placeAt(at, allPlaces())
  return place?.href == '/' && !homeOffer()
    ? { ...place, label: hosting().home?.title ?? 'Home' }
    : place
}

/** The address that shows the side, on a phone. */
export let MENU = '#menu'

// The side is shut by going on: the address drops the fragment showing it.
let shut = () => {
  if (globalThis.location?.hash == MENU) globalThis.location.replace('#')
}

/** The bar's menu: where a window is narrow, the way to the sidebar. */
export let SidebarMenu = () => (
  <Shell.Menu>
    <Button
      mod='quiet'
      href={MENU}
      data-pane=''
      aria-label='Open navigation'
    >
      <Glyph of={MenuIcon} />
    </Button>
  </Shell.Menu>
)

// The search line, which raises the palette over the page.
let SEARCH = '#search'

// The places that hold boards, where a dragged search's link is dropped to
// save it: the saved searches, and the favorites, which keep it a favorite.
let holders = (): Record<string, boolean> => ({
  [destinationPath('searches')]: false,
  [destinationPath('favorites')]: true,
})

// What a drag carries, as a search on this page's origin.
let carried = (ev: Drag) =>
  droppedSearch(
    ev.dataTransfer?.getData('text/uri-list') ||
      ev.dataTransfer?.getData('text/plain') || '',
    [globalThis.location?.origin, webOrigin()],
  )

// The app's name: the box's, or an app store's slug under its mount.
let brand = () => hosting().page.split('/').filter(Boolean)[0] ?? 'Tasks'

// The line a press or a drag is on: its own address within the app.
let lineAt = (ev: { target: EventTarget | null }): string | undefined => {
  let href = (ev.target as Element | null)?.closest?.('a[href]')
    ?.getAttribute('href')
  if (!href || href == MENU) return
  return href == SEARCH || !href.startsWith('/') ? href : localPath(href)
}

export let AppSidebar = () => {
  let path = useObserved(route)
  let listed = useDerived(allPlaces, [])
  // Each offer is a hook, and the offers are set once, before the first paint.
  let pins = pinnedOffers().flatMap((offer) => offer(inspectIo))
  let lines = [...listed.slice(0, 1), ...pins, ...listed.slice(1)]
  let lit = placeAt(path.split('#')[0], lines)?.href
  let actor = useObserved(owner)
  let home = homeOffer()
  let [over, setOver] = useState('')
  let holds = holders()
  let press = useRef<(href: string, ev: Press) => void>(null)
  press.current = (href, ev) => {
    if (href == SEARCH) {
      ev.preventDefault()
      shut()
      searchOpen.value = true
      return
    }
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button != 0) return
    shut()
    follow(href)(ev)
  }
  // A drag's data is only readable on drop, so a place lights for any link
  // dragged over it and saves what the drop turns out to carry.
  let on = {
    onClick: (ev: Press) => {
      let href = lineAt(ev)
      if (href != null) press.current!(href, ev)
    },
    onDragOver: (ev: Drag) => {
      let at = lineAt(ev)
      if (
        !at || !(at in holds) ||
        !ev.dataTransfer?.types.includes('text/uri-list')
      ) return
      ev.preventDefault()
      setOver(at)
    },
    onDragLeave: () => setOver(''),
    onDrop: (ev: Drag) => {
      setOver('')
      let at = lineAt(ev)
      let found = at && at in holds ? carried(ev) : undefined
      if (!found) return
      ev.preventDefault()
      save(found, '', holds[at!])
    },
  }
  let side = (waiting: number) => {
    let line = (p: Item): Item => ({
      ...p,
      href: pagePath(p.href),
      current: p.href == lit,
      over: p.href == over,
      // A count of what waits for the owner, on their home.
      ...p.href == '/' && waiting
        ? { across: { slug: '', count: waiting } }
        : {},
    })
    return (
      <Sidebar
        brand={{ mark: <Glyph of={SquareCheck} />, name: brand() }}
        home={pagePath('/')}
        label='Navigation'
        on={on}
        sections={[{
          id: 'find',
          label: 'Find',
          items: [{ href: SEARCH, label: 'Search', icon: SearchIcon }],
        }, {
          id: 'places',
          label: 'Places',
          items: lines.map(line),
        }]}
      />
    )
  }
  return home && actor
    ? (
      <Waiting
        offer={{
          waiting: (e, io) =>
            home.waiting?.(
              e,
              io,
              asideOffer()?.away(io, actor, Date.now()),
            ),
        }}
        eid={actor}
        always
      >
        {side}
      </Waiting>
    )
    : side(0)
}
