/** @jsxImportSource react */
// Results shown three ways, for a search and a saved board alike: a List of
// rows, a Table whose columns are the rows' components (the person picks
// which), and a Grid of cards. A search keeps its view and columns in its
// address (../../boards.ts); a board keeps them in the graph, on
// board{view, columns}. A search is saved as a board from its page's bar,
// from the palette, from the palette link's right-click menu, or by dropping
// that link on a sidebar place that holds boards (Navigation.tsx).
import { signal } from '@preact/signals-core'
import { useLayoutEffect, useRef } from 'react'
import { useObserved } from '@yaks/ux'
import { useDraft } from '@yaks/draft/input'
import { sends } from '@yaks/ux/composer'
import { Card, Composer, Notice, Tabs } from '@yaks/ui'
import { parse } from '@yaks/query'
import {
  columnsChange,
  readable,
  RESULTS,
  saveChanges,
  type Search,
  searchPath,
} from '../../boards.ts'
import { mutate, uuid } from '../../live.ts'
import type { Ent } from '../../types.ts'
import { bundlesOf } from '../../wire.ts'
import { useFilteredQuery } from '../Filter.tsx'
import { InspectPage } from '../inspect.tsx'
import { Icon } from '../icons.tsx'
import { icons } from '../Card.tsx'
import { linkProps, menuAt, navigate } from '../nav.tsx'
import { Entity } from '../Entity.tsx'
import { Id } from './Inline.tsx'
import { QueryList, summary } from './List.tsx'

let AGGREGATES = ['count', 'tally', 'distinct']

/** Whether a query answers a number or a tally rather than rows: such a
 * search shows only as its table. */
export let aggregated = (query: string): boolean => {
  try {
    return parse(query).clauses.some((c) => AGGREGATES.includes(c.kind))
  } catch {
    return false
  }
}

// A board as a table: its query's rows, a column per component, the columns
// it keeps (board.columns) or, where it keeps none, what every row carries.
export let BoardTable = ({ e }: { e: Ent }) => {
  let query = useFilteredQuery(e.eid, readable(String(e.board?.query ?? '')))
  let columns = e.board?.columns ?? []
  return (
    <InspectPage
      query={query}
      columns={columns}
      choose={(cols) => mutate(columnsChange(e, cols))}
      kept
    />
  )
}

// A board as a grid of cards.
export let BoardGrid = ({ e }: { e: Ent }) => (
  <QueryList eid={e.eid} query={String(e.board?.query ?? '')} grid />
)

// One result in a grid: a card headed by what the entity is called and its
// id, what it is in a line under them. The title is the link; right-click
// anywhere on the card serves the entity's menu.
export let GridTile = ({ e }: { e: Ent }) => (
  <Card onContextMenu={menuAt(e)}>
    <Card.Head>
      <Card.Title as='h3'>
        <Card.Link {...linkProps(e)}>{summary(e)}</Card.Link>
      </Card.Title>
      <Card.Actions>
        <Id e={e} />
      </Card.Actions>
    </Card.Head>
    <Card.Sub>
      <Entity eid={e.eid} view='Gist' />
    </Card.Sub>
  </Card>
)

/** The search whose name is being typed, to save it as a board; none while
 * no search is being saved. */
export let naming = signal<string | null>(null)

/** The board a search was just saved as, by the query it saved. */
export let saved = signal<{ query: string; eid: string } | null>(null)

/** Save a search as a board, `favorite` too where it is dropped on the
 * favorites; says it was saved where the search is shown. */
export let save = (s: Search, title = '', favorite = false): string => {
  let eid = uuid()
  mutate(...saveChanges(eid, s, title, favorite))
  saved.value = { query: s.query, eid }
  naming.value = null
  return eid
}

// The name a search is saved under, typed where the search is shown. Enter
// or Save writes the board, named the query where nothing is typed; Escape
// puts the line away. What is typed is the person's draft until it is saved.
export let SaveSearch = ({ search }: { search: Search }) => {
  let box = useRef<HTMLTextAreaElement>(null)
  let key = `save-search:${search.query}`
  let { sync, spend } = useDraft(key, box)
  useLayoutEffect(() => box.current?.focus(), [])
  let keep = () => {
    let eid = uuid()
    let changes = saveChanges(eid, search, box.current?.value ?? '')
    spend(bundlesOf(changes))
    saved.value = { query: search.query, eid }
    naming.value = null
  }
  return (
    <Composer
      as='form'
      aria-label='Save search'
      onSubmit={(ev: Event) => {
        ev.preventDefault()
        keep()
      }}
    >
      <Composer.Field
        lines
        elRef={box}
        aria-label='Board name'
        placeholder={`Name this search (${search.query})`}
        onInput={(ev: InputEvent) =>
          sync(ev.currentTarget as HTMLTextAreaElement)}
        onKeyDown={(ev: KeyboardEvent) => {
          if (ev.key == 'Escape') {
            ev.preventDefault()
            ev.stopPropagation()
            naming.value = null
            return
          }
          if (!sends(ev)) return
          ev.preventDefault()
          keep()
        }}
      />
      <Composer.Send type='submit'>Save</Composer.Send>
    </Composer>
  )
}

// What saving says, where the search is shown: the line to name it, or the
// board it was just saved as.
export let Saving = ({ search }: { search: Search }) => {
  let name = useObserved(naming)
  let done = useObserved(saved)
  if (name == search.query) return <SaveSearch search={search} />
  if (done?.query == search.query) {
    return (
      <Notice role='status'>
        Saved as <Entity eid={done.eid} view='Inline' />
      </Notice>
    )
  }
  return null
}

// The search page's tools, in its bar: a tab for each way to show the
// results, and Save.
export let SearchTools = ({ search }: { search: Search }) => (
  <Tabs mod='row'>
    {!aggregated(search.query) && RESULTS.map((v) => (
      <Tabs.Tab
        type='button'
        key={v}
        mod={v == search.view && 'on'}
        aria-label={v}
        aria-pressed={v == search.view}
        data-tip={v}
        onClick={() =>
          v != search.view &&
          navigate(searchPath({ ...search, view: v }), { replace: true })}
      >
        <Icon name={icons[v]} />
      </Tabs.Tab>
    ))}
    <Tabs.Tab
      type='button'
      aria-label='Save search'
      data-tip='save as a board'
      onClick={() => {
        saved.value = null
        naming.value = naming.value == search.query ? null : search.query
      }}
    >
      <Icon name='bookmark-plus' />
    </Tabs.Tab>
  </Tabs>
)

/** A search's page: its results in the view its address names. */
export let SearchResults = ({ search }: { search: Search }) => {
  let { query, view, columns } = search
  return (
    <>
      <Saving search={search} />
      {view == 'Table' || aggregated(query)
        ? (
          <InspectPage
            query={query}
            columns={columns}
            choose={(cols) =>
              navigate(searchPath({ ...search, columns: cols }), {
                replace: true,
              })}
          />
        )
        : (
          <QueryList
            eid={`search:${query}`}
            query={query}
            grid={view == 'Grid'}
          />
        )}
    </>
  )
}
