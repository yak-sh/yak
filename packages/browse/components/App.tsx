/** @jsxImportSource react */
import { Refused, useObserved } from '@yaks/ux'
import { useDerived } from './read.ts'
import { InspectPage, PagePart, PastPage } from './inspect.tsx'
import { hosting } from '../hosting.ts'
import { back, forward, left, scrolledTo } from '../history.ts'
import {
  configAt,
  destinationAt,
  newAt,
  newPath,
  schemaAt,
} from '../navigation.ts'
import { addressId, entityPath } from '../url.ts'
import { useEffect, useRef } from 'react'
import { walk } from '@yaks/ux/keys'
import { idOf, vocab } from '../types.ts'
import {
  config,
  ent,
  entityRead,
  mode,
  mutate,
  myClient,
  owner,
  useHold,
} from '../live.ts'
import { block, Loading, Section, Shell, Tabs, Viewport } from '@yaks/ui'
import { filterable, FilterInput } from './Filter.tsx'
import { applicable } from './registry.ts'
import { TabFace } from './Card.tsx'
import { Icon } from './icons.tsx'
import { homeOffer } from './offers.ts'
import {
  follow,
  Menu,
  menu,
  navigate,
  route,
  screenBuried,
  screenGone,
  screenResolving,
  screenTarget,
} from './nav.tsx'
import { useDrafts } from '../domain-host.tsx'
import { Run, run } from './Run.tsx'
import { Search, searchOpen } from './Search.tsx'
import { SearchResults, SearchTools } from './views/Results.tsx'
import {
  boardView,
  listQuery,
  REMEMBERED,
  searchOf,
  viewChange,
} from '../boards.ts'
import { Make } from './Make.tsx'
import { makesOffers } from './offers.ts'
import { made, says } from '../new.ts'
import { Status } from './Status.tsx'
import { Entity } from './Entity.tsx'
import { tips } from '@yaks/ui'
import { Keybindings } from './Keybindings.tsx'
import {
  allDestinations,
  AppSidebar,
  MENU,
  SidebarMenu,
  titleAt,
} from './places.tsx'
import { Updates } from './Updates.tsx'
import { Layer } from '@yaks/ui'
import { Icon as Glyph } from '@yaks/ui/Icon'
import { Recent } from './Recent.tsx'
import { QueryList } from './views/List.tsx'
import { Id } from './views/Inline.tsx'
import { refusalOf, retryOf } from './answered.ts'
import { Configuration } from './Configuration.tsx'
import { New } from './New.tsx'
import { Peek } from './Peek.tsx'
import { MarkdownHost } from './Markdown.tsx'
import { Fault } from './Fault.tsx'

tips() // mount the one delegated [data-tip] tooltip (idempotent)

let { Tab } = Tabs

// The URL named nothing the cache can resolve — a typo'd id, a dead
// entity, a foreign graph's number. The 404 face keeps the whole shell
// (the sidebar, `/` search, the : statusbar): a dead link offers the doors,
// never a blank wall.
let LostFrame = block('section', 'Lost', {
  Code: 'p',
  Id: 'code',
  Hint: 'p',
  Key: 'kbd',
})
let { Code, Hint } = LostFrame
let Lost = ({ at }: { at: string }) => {
  let path = new URL(at, 'http://x').pathname
  return (
    <LostFrame>
      <Code>404</Code>
      <p>
        <LostFrame.Id>{decodeURIComponent(path)}</LostFrame.Id>{' '}
        names nothing here — a mistyped id, or an entity that's gone.
      </p>
      <Hint>
        press <LostFrame.Key>/</LostFrame.Key> to search, or{' '}
        <a href='/' onClick={follow('/')}>
          head home
        </a>
      </Hint>
    </LostFrame>
  )
}

// The id is real but outside the working set, and its server resolve is in
// flight (nav.tsx screenResolving) — the honest interim between a cache miss
// and the answer, so a slow addressed subscription reads as "loading", never a false 404
// (M-16612). It settles to the entity or to Lost when the resolve lands.
let Resolving = ({ at }: { at: string }) => {
  let path = new URL(at, 'http://x').pathname
  return <Loading>Loading {decodeURIComponent(path)}…</Loading>
}

// The one page the address names, under its bar: `/` is home (the owner, in
// the home page a package offers, or the host's own list where none does),
// `/T-123` that entity with `?v=` picking its view, `/?.task` a search,
// `/map` the schema and `/<key>` a destination's list. The bar says what
// the page is and holds what it offers: a filter, its views, its menu.
export let Page = ({ at }: { at: string }) => {
  // Hold a route sub for the entity while it's the page — under a partial
  // cache an entity reached by direct URL is in no defining set, so this is
  // what loads it; a no-op under a whole-graph cache.
  let url = new URL(at, 'http://x')
  let found = searchOf(at)
  let making = newAt(at)
  // `?at=<transaction>` reads the entity as it was just after it; an id that
  // names a deleted entity reads what it held last.
  let past = url.searchParams.get('at') ?? undefined
  let scroll = useObserved(left)
  let buried = useDerived(() => screenBuried(at), [at])
  let place = destinationAt(at, allDestinations())
  let t = useDerived(() => screenTarget(at), [at])
  let home = url.pathname == '/' && !url.search
  let offered = home ? homeOffer() : undefined
  let actor = useObserved(owner)
  // The owner's home page holds what its view asks, never the owner's
  // neighborhood, and opening it is not opening the owner.
  // Keep the addressed subscription when its answer resolves a human id to
  // a canonical eid. Its existing membership already proves that identity;
  // replacing it would throw away readiness and fetch the same row again.
  let rootEid = offered || place || making || schemaAt(at) || configAt(at)
    ? undefined
    : addressId(decodeURIComponent(url.pathname.slice(1))) ?? t?.eid
  useHold(rootEid && { entity: rootEid })
  let { read, e } = useDerived(() => {
    let read = rootEid && config.host
      ? entityRead(rootEid, undefined, t?.eid)
      : undefined
    let e = read?.ready ? read.value : t ? ent(t.eid) : undefined
    return { read, e }
  }, [rootEid, t])
  let tabs = e ? applicable(e) : []
  // A coarse pointer with no explicit view defaults a Canvas to List: its
  // spatial face eagerly renders every pinned card and floods a phone (the
  // mobile door, views/List.tsx). Other pages keep their first face.
  let coarse = globalThis.matchMedia?.('(pointer: coarse)').matches
  // A board opens on the view it remembers (board.view), and choosing one of
  // its results views remembers that one (../boards.ts).
  let view = e?.board
    ? boardView(e, tabs, t?.view)
    : t?.view && tabs.includes(t.view)
    ? t.view
    : coarse && tabs[0] == 'Canvas' && tabs.includes('List')
    ? 'List'
    : tabs[0]
  let show = (v: string) => {
    let url = new URL(at, 'http://x')
    let change = e && viewChange(e, v)
    if (change) mutate(change)
    let first = !e?.board ? tabs[0] : REMEMBERED.has(v) ? v : boardView(e, tabs)
    if (v == first) url.searchParams.delete('v')
    else url.searchParams.set('v', v)
    navigate(url.pathname + url.search, { replace: true })
  }
  // Home is the owner in the home page a package offers, or the host's own
  // list where none does; either way it is named for itself, never for the
  // person.
  let list = home && !offered
  let named = titleAt(at)
  let page = home ? undefined : e
  let rows = place?.page?.query ? `destination:${place.href}` : undefined
  let filter = place
    ? place.page?.search ? undefined : rows
    : list
    ? 'app-browse'
    : page && filterable.has(view ?? '')
    ? page.eid
    : undefined
  let makes = place?.page?.makes
  let listing = place
    ? makes && [`.kind=${makes.kind}`, place.page?.query].filter(Boolean)
      .join('&')
    : found
    ? found.query
    : list
    ? hosting().home?.query
    : page && listQuery(page, view)
  let start = making?.from
    ? made(vocab, making.from, makesOffers())?.makes
    : undefined
  return (
    <>
      <Shell.Bar>
        <SidebarMenu />
        <Shell.Title>
          {page
            ? (
              <>
                <Id e={page} />
                <Entity eid={page.eid} view='Bar.Title' />
              </>
            )
            : found
            ? (
              <>
                <Shell.Icon>
                  <Icon className='Shell_Glyph' name='search' size={16} />
                </Shell.Icon>
                Search
              </>
            )
            : making
            ? (
              <>
                <Shell.Icon>
                  <Icon className='Shell_Glyph' name='plus' size={16} />
                </Shell.Icon>
                {start ? says(vocab, start) : 'New'}
              </>
            )
            : named && (
              <>
                <Shell.Icon>
                  <Glyph className='Shell_Glyph' of={named.icon} />
                </Shell.Icon>
                {named.label}
              </>
            )}
        </Shell.Title>
        <Shell.Tools>
          {place?.page?.search && <PagePart view={place.page.search} />}
          {filter && <FilterInput eid={filter} />}
          {found && <SearchTools search={found} />}
          {page && (
            <Tabs mod='row'>
              {tabs.length > 1 && tabs.map((v) => (
                <Tab
                  type='button'
                  key={v}
                  mod={v == view && 'on'}
                  aria-label={v}
                  data-tip={v}
                  onClick={() => v != view && show(v)}
                >
                  <TabFace view={v} eid={page.eid} />
                </Tab>
              ))}
              {
                /* The page's dropdown: the same menu a card's right-click
              serves, hung from the bar's far edge. Pointerdown must not
              bubble — the shell's close-on-press would eat the toggle. */
              }
              <Tab
                type='button'
                aria-label='Menu'
                data-tip='menu'
                onPointerDown={(ev: Event) => ev.stopPropagation()}
                onClick={(
                  ev: MouseEvent & { currentTarget: HTMLElement },
                ) => {
                  if (menu.value) {
                    menu.value = null
                    return
                  }
                  let r = ev.currentTarget.getBoundingClientRect()
                  menu.value = {
                    x: r.right,
                    y: r.bottom,
                    href: entityPath(idOf(page)),
                    eid: page.eid,
                    align: 'right',
                  }
                }}
              >
                <Icon name='ellipsis-vertical' />
              </Tab>
            </Tabs>
          )}
          {listing && (
            <Make
              query={listing}
              list={filter ?? (found ? `search:${found.query}` : at)}
              only={makes}
            />
          )}
        </Shell.Tools>
      </Shell.Bar>
      <Viewport
        id={`browse:${at}`}
        className='Shell_Body'
        start={scroll}
        onScroll={scrolledTo}
      >
        {configAt(at)
          ? <Configuration />
          : making
          ? <New at={making} />
          : schemaAt(at)
          ? <InspectPage map />
          : found
          ? <SearchResults search={found} />
          : place
          ? (
            <>
              {place.page?.view && <PagePart view={place.page.view} />}
              {place.page?.query && (place.href == '/recent'
                ? <Recent eid={rows!} query={place.page.query} />
                : <QueryList eid={rows!} query={place.page.query} />)}
            </>
          )
          : !e && screenGone(at)
          ? buried
            ? (
              <PastPage
                eid={buried}
                id={buried}
                at={past}
                lost={<Lost at={at} />}
              />
            )
            : <Lost at={at} />
          : read?.state.status == 'failed'
          ? (
            <Refused
              failed='This page could not load.'
              refused={refusalOf(read)!}
              retry={retryOf(read)}
            />
          )
          : read && !read.ready
          ? <Loading />
          : past && e
          ? (
            <PastPage
              eid={e.eid}
              id={idOf(e)}
              at={past}
              lost={<Lost at={at} />}
            />
          )
          : offered?.updates && actor
          ? <Updates home={offered} actor={actor} />
          : offered && e
          ? <Entity eid={e.eid} view={offered.view} />
          : e
          ? <Entity eid={e.eid} view={view} />
          : list
          ? (
            <>
              <Section>
                <Section.Title>Browse the graph</Section.Title>
                <Section.Sub>
                  {hosting().home
                    ? (
                      <>
                        Entities matching <code>{hosting().home!.query}</code>.
                      </>
                    )
                    : (
                      <>
                        Entities with documents, newest created first.
                      </>
                    )} Use the filter to narrow this list.
                </Section.Sub>
              </Section>
              <QueryList
                eid='app-browse'
                query={hosting().home?.query ?? '.doc'}
              />
            </>
          )
          : screenResolving(at)
          ? <Resolving at={at} />
          : <Lost at={at} />}
      </Viewport>
    </>
  )
}

export let App = () => {
  // What the app draws for this person everywhere inside it: their drafts,
  // and this tab's own screen rows (cursor, camera, folds, shelf).
  useDrafts()
  let me = useDerived(myClient, [])
  let path = useObserved(route)
  // The fragment that shows the side is not part of the page.
  let at = path.endsWith(MENU) ? path.slice(0, -MENU.length) : path
  useHold(me && { client: me })
  // `/` raises the search palette over ANY page — canvas, doc, board.
  // The shell owns the hotkey and the one <Search> mount so any page can
  // search; a pick opens the hit as the page in its default view.
  useEffect(() => {
    // `n` opens New the same way, unmodified, so a shortcut keeps its own.
    let key = (e: KeyboardEvent) => {
      let n = e.key == 'n' && !e.ctrlKey && !e.metaKey && !e.altKey
      if (mode.value != 'normal' || e.repeat || e.key != '/' && !n) return
      if (
        e.target instanceof HTMLElement &&
        e.target.matches('input, textarea, select, [contenteditable]')
      ) return
      e.preventDefault()
      if (n && hosting().readOnly) return
      if (n) navigate(newPath())
      else searchOpen.value = true
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  // Vim's keys move a cursor over the whole frame, the sidebar and the page,
  // or over the peek, menu or popover in front (@yaks/ux/keys); a walk from
  // nowhere starts in the page. On the document, so a terminal's keydown
  // reaches it as a browser's does. They rest on the command line and over a
  // selection; insert mode is a field's own focus, which the walk leaves be.
  let shell = useRef<HTMLElement>(null)
  useEffect(() => {
    let keys = walk({
      surface: () => shell.current,
      start: () => shell.current?.querySelector('.Shell_Main'),
      back,
      forward,
    })
    let key = (e: KeyboardEvent) =>
      mode.value != 'command' && mode.value != 'visual' && keys.key(e)
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', keys.point)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', keys.point)
    }
  }, [])
  return (
    <MarkdownHost>
      <Shell
        elRef={shell}
        className='Browse'
        onPointerDown={() => {
          menu.value = null
          run.value = null
        }}
      >
        <Fault place='Navigation'>
          <AppSidebar />
        </Fault>
        <Shell.Main as={Layer.Cover}>
          {
            /* On a phone the page slides aside to show the side under it,
              and a press on what still shows of it closes the side. */
          }
          <Layer.Shut
            href='#'
            data-pane=''
            tabIndex={-1}
            aria-hidden='true'
          />
          <Fault key={at} place='Page'>
            <Page at={at} />
          </Fault>
          <Fault place='Status'>
            <Status />
          </Fault>
        </Shell.Main>
        <Fault place='Peek'>
          <Peek />
        </Fault>
        <Fault place='Menu'>
          <Menu />
        </Fault>
        <Fault place='Run'>
          <Run />
        </Fault>
        <Fault place='Search'>
          <Search open={(eid) => navigate(entityPath(idOf(ent(eid))))} />
        </Fault>
        <Fault place='Keybindings'>
          <Keybindings />
        </Fault>
      </Shell>
    </MarkdownHost>
  )
}
