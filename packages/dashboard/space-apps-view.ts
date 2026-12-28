import { Search } from '@yaks/ui/Search'
import type { Making } from '@yaks/ui/parts'
import { Select } from '@yaks/ui/Select'
import { matches } from '@yaks/ux/search'
/**
 * A space's Apps page (`/manage/<space>/apps`), drawn from rows
 * (./space-apps.ts). Each row opens one app. The page offers to connect
 * an agent when none is connected and to make the first app when the space
 * has none. The server draws it for the first paint. The browser redraws it
 * when rows move and as a person searches or orders the list
 * (./space-apps-browser.ts).
 *
 * @module
 */
import { createElement as h, Fragment, type ReactNode as Kids } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Rows } from '@yaks/ui/Rows'
import { appTile } from './app-tile.ts'
import {
  dialog,
  empty,
  firstAsk,
  labeled,
  option,
  pasteLink,
  state,
} from './page-parts.ts'
import { managePath } from '@yaks/platform/routes'
import { aboutPath } from './space-switch.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { CHAT, type Listed, type ListedApp, writersOf } from './space-apps.ts'
import type { El } from '@yaks/ui/parts'

/** What the Apps page says beside the rows: whose and which space's it is,
 * the space's host, the link an agent connects from, and what the list was
 * asked to find and how to order it. */
export type AppsView = {
  person: string
  space: { eid: string; slug: string }
  host: string
  agent: string
  sift: { q: string; sort: string }
  canManage?: boolean
  undoTrash?: { app: string; say: string }
}

/** The rows the page is drawn from: the apps and
 * how many agents the person connected, undefined until it is known. */
export type AppsRows = {
  apps: ListedApp[]
  agents?: number
  /** A live refresh keeps the order already on screen. */
  order?: ReadonlyMap<string, number>
}

// When an app last changed: its last deploy, or else when it was made.
let changed = (a: Listed) => (a.deployed ?? a.made)?.at ?? ''
let named = (a: Listed) => a.title || a.slug

// The orders the page offers, the first the one it opens in.
let ORDERS = [
  ['changed', 'Recent'],
  ['name', 'Name'],
] as const

/** The apps whose name or address holds every word of `q`, newest change
 * first, or with `sort` 'name', by name. An existing order keeps each app
 * in place and adds new matches at the end. */
/// sifted([], 'x', 'name') -> []
export let sifted = <T extends Listed>(
  apps: T[],
  q = '',
  sort = '',
  order?: AppsRows['order'],
): T[] => {
  let rank = (a: Listed) => order?.get(a.eid) ?? order?.size ?? 0
  return apps
    .filter((a) => matches(q, a.title, a.slug))
    .toSorted((a, b) =>
      rank(a) - rank(b) ||
      (sort == 'name'
        ? named(a).localeCompare(named(b))
        : changed(b).localeCompare(changed(a)))
    )
}

let SEARCH = 'search-apps'

/** What the Apps page's title bar offers to make in `space`. */
export let appsNew = (space: string): Making => ({
  label: 'New app',
  href: managePath('new', space),
})

/** The title bar's search and the list's order submit together. */
export let appsSearch = (sift: AppsView['sift']): El =>
  h(Search, { id: SEARCH, label: 'Search apps', defaultValue: sift.q })

let orderBy = (sort: string) =>
  h(
    Select,
    { name: 'sort', form: SEARCH, 'aria-label': 'Order' },
    ORDERS.map(([value, label]) =>
      option(value, label, (sort || 'changed') == value)
    ),
  )

/** Where a person who has not connected an agent is asked to, hidden once
 * one is (`agents`, their count, undefined until known). */
export let connectCard = (
  agents: number | undefined,
  link: string,
): El =>
  h(
    Card,
    {
      mod: 'accent',
      ...state(false, agents),
      title: 'Connect your agent',
      subtitle:
        'Build and improve your apps in the conversations you already have with Claude or ChatGPT.',
      actions: h(
        Card.Action,
        { href: managePath('agents') },
        'Connect agent',
      ),
    },
    pasteLink(link),
  )

let trashId = (app: Listed) => `trash-app-${app.eid}`

let canManage = (view: AppsView, app: Listed) =>
  view.canManage && `${view.space.slug}/${app.slug}` != PLATFORM_STORE

let renameId = (app: Listed) => `rename-app-${app.eid}`

let confirmTrash = (app: Listed) =>
  dialog(
    trashId(app),
    `Move ${named(app)} to trash?`,
    'You can restore this app from the trash.',
    (cancel) =>
      h(
        Card.Form,
        { method: 'post' },
        h(
          Card.Actions,
          null,
          h(Button, { ...cancel, autofocus: true }, 'Cancel'),
          h(Button, {
            type: 'submit',
            name: 'trashApp',
            value: app.eid,
            mod: 'danger',
          }, 'Move to trash'),
        ),
      ),
  )

// Its new name, which its address keeps (app_set `title`).
let rename = (app: Listed) => {
  let id = renameId(app)
  return dialog(
    id,
    `Rename ${named(app)}`,
    `Its address stays /${app.slug}/.`,
    (cancel) =>
      h(
        Form,
        { method: 'post' },
        h(Form.Hidden, { name: 'renameApp', value: app.eid }),
        h(
          Form.Field,
          null,
          h(Form.Label, { htmlFor: `${id}-name` }, 'Name'),
          h(Field, {
            id: `${id}-name`,
            name: 'title',
            defaultValue: named(app),
            placeholder: 'The app’s name',
            required: true,
            autofocus: true,
          }),
        ),
        h(
          Form.Actions,
          null,
          h(Button, cancel, 'Cancel'),
          h(Button, { type: 'submit', mod: 'go' }, 'Rename'),
        ),
      ),
  )
}

let chatId = (app: Listed) => `chat-app-${app.eid}`

let chat = (app: Listed) => {
  let id = chatId(app)
  return dialog(
    id,
    `Operator chat in ${named(app)}`,
    'Chat uses the space’s model budget. Visitors can only use chat if they can open this app.',
    (cancel) =>
      h(
        Form,
        { method: 'post' },
        h(Form.Hidden, { name: 'chatApp', value: app.eid }),
        labeled(
          `${id}-access`,
          'Who can chat',
          h(
            Select,
            { id: `${id}-access`, name: 'chat' },
            Object.entries(CHAT).map(([value, label]) =>
              option(value, label, value == (app.chat ?? 'off'))
            ),
          ),
        ),
        h(
          Form.Actions,
          null,
          h(Button, cancel, 'Cancel'),
          h(Button, { type: 'submit', mod: 'go' }, 'Save'),
        ),
      ),
  )
}

let trashed = ({ app, say }: NonNullable<AppsView['undoTrash']>) =>
  h(Card, {
    as: 'form',
    method: 'post',
    title: h('span', { role: 'status' }, say),
    titleAs: 'p',
    empty: true,
    actions: h(
      Card.Action,
      { type: 'submit', name: 'restoreApp', value: app },
      'Undo',
    ),
  })

// The host is the space’s, the same on every row.
let listed = (view: AppsView, { apps, order }: AppsRows) => {
  let { slug } = view.space
  let n = apps.length
  let shown = sifted(apps, view.sift.q, view.sift.sort, order)
  let writers = writersOf(apps)
  return [
    h(
      Card,
      {
        title: shown.length != n
          ? `${shown.length} of ${n} apps`
          : n == 1
          ? '1 app'
          : `${n} apps`,
        actions: orderBy(view.sift.sort),
      },
      h(
        Rows,
        { as: 'ul', id: 'apps' },
        shown.map((a) =>
          appTile(a, {
            at: `https://${view.host}`,
            repair: a.repair,
            editor: true,
            manage: `${aboutPath(slug, a.slug)}#app`,
            ...canManage(view, a)
              ? { trash: trashId(a), rename: renameId(a), chat: chatId(a) }
              : {},
            visits: `${managePath('visits', slug)}#visits-${a.slug}`,
            made: a.made,
            deployed: a.deployed,
            writers,
            me: view.person,
            gallery: a.gallery,
          })
        ),
      ),
      !shown.length
        ? h(Rows.Note, null, 'No app name or address matches the search.')
        : null,
    ),
    shown.filter((a) => canManage(view, a)).map((a) => [
      confirmTrash(a),
      rename(a),
      chat(a),
    ]),
  ]
}

// No app yet: what the page will hold, and how to make the first.
let none = (view: AppsView, agents?: number) =>
  empty(
    'No apps yet',
    h(
      'div',
      state(true, agents),
      h('p', null, 'Ask your agent to make your first app.'),
      firstAsk(),
    ),
    h(
      'div',
      state(false, agents),
      h(
        'p',
        null,
        'A recipe box, a book club page, a tool for your day. Start with an idea.',
      ),
      h(
        'a',
        { href: managePath('new', view.space.slug) },
        'More ways to make an app',
      ),
    ),
  )

/** The Apps page: `view`, drawn from `rows`. */
export let appsView = (view: AppsView, rows: AppsRows): Kids =>
  h(
    Fragment,
    null,
    view.undoTrash && trashed(view.undoTrash),
    // The connection check can finish after first paint. Keep the prompt
    // below an existing list and first on the empty page.
    rows.apps.length ? listed(view, rows) : null,
    connectCard(rows.agents, view.agent),
    rows.apps.length ? null : none(view, rows.agents),
  )
