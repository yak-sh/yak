/**
 * The Connections page as a browsing app shows it on a server that keeps one
 * person's connections (./served.ts): the view and script yaks.app's page uses
 * (./connections-view.ts, ./connections-browser.ts), read and pressed through
 * the server's `POST /connections/page` (./routes.ts).
 *
 * It is read again when a connection in the graph moves, so a key an agent
 * asked for appears without a reload.
 *
 * @module
 */
import { createElement as h, type JSX, useEffect, useRef } from 'react'
import type { Bundle } from '@yaks/graph'
import type { Props, View } from '@yaks/inspect'
import { WriteRefused } from '@yaks/client'
import { drafts } from '@yaks/draft/input'
import { SAVE_THROUGH, type SavingForm } from '@yaks/dashboard/page-parts'
import { CallError } from '@yaks/tools/errors'
import { bindSave } from '@yaks/ux/save'
import { searchFor } from '@yaks/ux/search'
import { Head, Search } from '@yaks/ui'
import { inPage } from '@yaks/ui/in-page'
import { showError } from '@yaks/ui/ErrorNotice'
import { bindConnections } from './connections-browser.ts'
import {
  type Acted,
  actedRow,
  actOf,
  askOf,
  pageAsked,
} from './connections-page.ts'
import { type ConnectionsView, connectionWords } from './connections-view.ts'

type Answered = { view: ConnectionsView; rows: Bundle[]; acted?: Acted }

/** What reaches the server's page door. */
export type Send = (body: unknown) => Promise<Answered>

let send: Send = async (body) => {
  let response = await fetch('/connections/page', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  let answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  throw new WriteRefused([], {
    error: answer.error ?? 'Refused',
    message: answer.message ?? 'The server could not answer.',
  })
}

/** The page's rows as `bindConnections` watches and writes them, over `send`.
 * `first` answers the ask the page opened with, and `reread` asks every open
 * watch again. */
export let pageClient = (first: Answered, send: Send) => {
  type Open = {
    ask: string
    rows: Bundle[]
    refused?: string
    heard: Set<(rows: Bundle[]) => void>
  }
  let open = new Set<Open>()
  let tell = (one: Open, rows: Bundle[]) => {
    one.rows = rows
    one.refused = undefined
    for (let fn of one.heard) fn(rows)
  }
  let read = async (one: Open) => {
    try {
      let { rows } = await send({ ask: one.ask })
      if (open.has(one)) tell(one, rows)
    } catch (error) {
      one.refused = error instanceof Error ? error.message : String(error)
      for (let fn of one.heard) fn(one.rows)
    }
  }
  return {
    reread: () => Promise.all([...open].map(read)),
    watch: (query: string) => {
      let ask = pageAsked(query)?.ask ?? ''
      let one: Open = {
        ask,
        rows: ask == first.view.ask ? first.rows : [],
        heard: new Set(),
      }
      open.add(one)
      if (!one.rows.length) void read(one)
      return {
        query,
        get value() {
          return one.rows
        },
        get ready() {
          return one.rows.length > 0
        },
        get status() {
          return one.refused ? 'refused' : one.rows.length ? 'live' : 'loading'
        },
        offline: false,
        get refused() {
          return one.refused
        },
        subscribe: (fn: (rows: Bundle[]) => void) => {
          one.heard.add(fn)
          return () => void one.heard.delete(fn)
        },
        close: () => void open.delete(one),
      }
    },
    mutate: async (bundles: Bundle[]): Promise<Bundle[]> => {
      let act = actOf(bundles)
      if (!act) throw new Error('The Connections page writes only its presses.')
      let ask = [...open].at(-1)?.ask ?? ''
      let { rows, acted } = await send({
        ask,
        act: { page: act.page, form: act.form },
      })
      for (let one of open) if (one.ask == ask) tell(one, rows)
      return [actedRow(act.eid, acted ?? {}), ...rows]
    },
  }
}

let LIST = 'connections-list'

// Where the page's unsaved fields are kept: with the app's other drafts. A
// credential's form is private to the bar (`data-save-reset`), which never
// drafts it.
let unsaved = () => {
  let at = (place: string) => `connections:${place}`
  return {
    text: (place: string) => drafts.text(at(place)),
    type: (place: string, text: string) => drafts.type(at(place), text),
    follow: drafts.follow,
  }
}

// A form saved by the page's bar: through the page where it says how, else
// posted as itself, as a credential is.
let saved = async (form: HTMLFormElement, body: FormData) => {
  let through = (form as SavingForm)[SAVE_THROUGH]
  if (through) {
    let out = await through(body)
    return typeof out == 'object' ? out.say : out
  }
  let response = await fetch('/connections', { method: 'POST', body })
  let said = await response.json().catch(() => null)
  if (response.ok && said) return said.say as string
  throw new CallError(
    'arguments',
    said?.say ?? said?.message ??
      'The form could not be saved. It still has your changes. Try again.',
  )
}

/** The page's search, for the title bar. The page's script finds it by the
 * list it controls. */
let ConnectionsSearch = (): JSX.Element | null =>
  inPage()
    ? h(Search, {
      label: 'Search connections',
      controls: LIST,
      defaultValue: connectionWords(new URLSearchParams(location.search)),
      onSubmit: (ev: Event) => ev.preventDefault(),
    })
    : null

let ConnectionsPart = ({ got, io }: Props): JSX.Element => {
  let list = useRef<HTMLDivElement>(null)
  let client = useRef<ReturnType<typeof pageClient> | null>(null)
  useEffect(() => {
    if (!inPage()) return
    let gone = false
    let unbind = () => {}
    let root = list.current!
    let ask = askOf(new URLSearchParams(location.search))
    send({ ask }).then((first) => {
      if (gone) return
      root.dataset.connectionsView = JSON.stringify(first.view)
      client.current = pageClient(first, send)
      // Words typed while the list loaded are searched once it is here.
      let field = searchFor(root)?.querySelector('input')
      let typed = field?.value ?? ''
      let close = bindConnections(
        root,
        client.current as unknown as Parameters<typeof bindConnections>[1],
      )
      if (field && field.value != typed) {
        field.value = typed
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
      let bar = bindSave(root, {
        drafts: unsaved(),
        save: async (form, body) => {
          let said = await saved(form, body)
          await client.current?.reread()
          return said
        },
        report: (error) => {
          if (!(error instanceof CallError)) globalThis.reportError?.(error)
        },
      })
      unbind = () => {
        bar.close()
        close()
      }
    }).catch((error) => {
      if (gone) return
      if (!(error instanceof WriteRefused)) globalThis.reportError?.(error)
      showError(
        root,
        error instanceof WriteRefused
          ? error.message
          : 'The connections could not be loaded. Reload the page to try again.',
      )
    })
    return () => {
      gone = true
      client.current = null
      unbind()
    }
  }, [])
  // A connection moved in the graph: an agent asked for one, a key was given.
  let moved = JSON.stringify(got.connections?.rows ?? [])
  let seen = useRef(moved)
  useEffect(() => {
    if (seen.current == moved) return
    seen.current = moved
    void client.current?.reread()
  }, [moved])
  return h(
    'article',
    {},
    h(
      Head,
      {},
      h(Head.Title, {}, 'Connections'),
      h(
        Head.Sub,
        {},
        inPage()
          ? 'The outside services this server can use for you.'
          : 'Open this page in a browser to connect a service.',
      ),
    ),
    h('div', { ref: list, id: LIST }),
    // A terminal runs no page script: it lists what the graph holds.
    inPage()
      ? null
      : (got.connections?.rows ?? []).map((c) =>
        h('div', { key: c.entity.eid }, io.show(c, 'Tile'))
      ),
  )
}

/** The page and its search, as the browsing app draws them. */
export let inspectViews: View[] = [{
  view: 'Connections.Page',
  match: true,
  asks: () => ({ connections: '.connection *' }),
  Render: ConnectionsPart,
}, {
  view: 'Connections.Search',
  match: true,
  Render: ConnectionsSearch,
}]
