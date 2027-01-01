import type { DomainAccount } from '@yaks/domains/pages'
import { Search as PageSearch } from '@yaks/ui/Search'
import { type El, Select } from '@yaks/ui/parts'
/**
 * A space's Settings and Domains pages (`/manage/<space>/settings`,
 * `…/domains`), drawn from rows (./space-pages.ts): the space's
 * settings, its domains, and the apps it holds, as the side
 * lists them (./side-rows.ts). What the page says beside the rows
 * (`SpaceView`) is what changes only by leaving it. The server draws it for
 * the first paint, and the browser draws it again as the rows move
 * (./space-pages-browser.ts).
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { DropField } from '@yaks/ui/DropField'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { MoreMenu } from '@yaks/ux/context-menu'
import {
  type DomainOffer,
  domainsPage,
  type Note,
  type Notes,
} from '@yaks/domains/pages'
import {
  addressBox,
  dialog,
  fieldsOf,
  heading,
  labeled,
  option,
  type PageSection,
  said,
  saving,
  section,
  send,
} from './page-parts.ts'
import { logoUpload, managePath, type MarkedApp } from '@yaks/platform/routes'
import { domainHost } from '@yaks/platform/domain-host'
import { type SpaceChoice, spaceTile } from '@yaks/ui/space-pick'
import { LOGO_TYPES } from '@yaks/blob/space-logo'
import {
  accountsOf,
  domainsOf,
  offersOf,
  settingsOf,
  type SpaceSettings,
  suggestionsOf,
} from './space-pages.ts'
import type { Domain } from '@yaks/domains/pages'
import { appsOf } from './side-rows.ts'
import type { Bundle } from '@yaks/graph'

export let settingsSections: {
  logo: PageSection
  general: PageSection
  home: PageSection
  name: PageSection
  address: PageSection
  remove: PageSection
} = {
  logo: section('logo', 'Logo', 'icon image'),
  general: section('general', 'General', 'branding badge byline'),
  home: section('your-home', 'Front page', 'home app'),
  name: section('space-title', 'Space name', 'rename'),
  address: section('your-address', 'Address', 'subdomain slug'),
  remove: section('delete-this-space', 'Delete this space', 'remove'),
}

/** Which of a space's pages. */
export type SpacePage = 'settings' | 'domains'

/** What the page says beside the rows: whose it is, which space (by eid)
 * and page, the platform's apex, and on Domains whether checkout is on and
 * which checkout it is back from. */
export type SpaceView = {
  person: string
  space: string
  page: SpacePage
  apex: string
  machines?: { id: string; name: string; browser: boolean }[]
  /** The spaces a domain can be offered to (@yaks/ui/space-pick). */
  spaces?: SpaceChoice[]
  checkout?: boolean
  renewed?: string
  ordered?: string
}

/** A domain search: what was asked, and once answered, what came of it. */
export type Search = { query: string; found?: DomainOffer[]; error?: string }

/** The rows the page is drawn from, and what came of each press on it. */
export type SpaceRows = {
  settings: SpaceSettings
  apps: MarkedApp[]
  domains?: Domain[]
  search?: Search
  /** The domains suggested for the space so far, and whether the fresh
   * ones are in. */
  suggested?: { found: DomainOffer[]; error?: string; ready: boolean }
  /** The registrar accounts the space connected. */
  accounts?: DomainAccount[]
  notes?: Notes
}

/** The rows `root` is drawn from, once each is in, and what the page holds
 * beside them: the search typed and what came of each press. */
export type Held = {
  settings: Bundle[]
  apps: Bundle[]
  page?: Bundle[]
  offers?: Bundle[]
  /** The domains suggested for the space: the last kept, then fresh. */
  suggested?: Bundle[]
  /** The registrar accounts the space connected, once they are read. */
  accounts?: Bundle[]
  /** Whether `suggested` is the fresh answer, not the last kept. */
  suggestedFresh?: boolean
  query?: string
  notes?: Notes
}

/** What the page `view` names is drawn from, of `held`; undefined until each
 * row it needs is in. */
export let heldRows = (view: SpaceView, held: Held): SpaceRows | undefined => {
  let settings = settingsOf(held.settings)
  if (!settings || (view.page != 'settings' && !held.page)) return undefined
  let page = held.page ?? []
  let search: Search | undefined = held.query
    ? { query: held.query, ...held.offers && offersOf(held.offers) }
    : undefined
  let notes = { ...held.notes }
  if (search && !search.found && !search.error) {
    notes.search ??= { words: 'Searching…' }
  } else if (search?.found && !search.error && !notes.search) {
    let count = search.found.filter((o) => o.first).length
    notes.search = {
      words: count == 1 ? '1 domain available.' : `${count} domains available.`,
    }
  }
  return {
    settings,
    apps: appsOf(held.apps, view.space),
    domains: domainsOf(page),
    search,
    suggested: {
      found: [],
      ...held.suggested && suggestionsOf(held.suggested),
      ready: !!held.suggestedFresh,
    },
    accounts: accountsOf(held.accounts ?? []),
    notes,
  }
}

let named = (s: SpaceSettings) => s.title || s.slug

// Settings' Logo: the space's picture, or its letter, beside a drop zone
// that sends its own form as soon as a file is chosen (the page's script
// sends it in place, ./space-pages-browser.ts), and Remove where there is
// one to take off. What came of either is said under them.
let logoCard = (s: SpaceSettings, note?: Note) =>
  h(
    Card,
    {
      ...heading(settingsSections.logo),
      subtitle: 'Shown beside the space’s name. A square picture looks best.',
    },
    h(
      Form,
      {
        className: 'Desk_Logo',
        'data-logo': '',
        method: 'post',
        action: logoUpload(s.slug),
        enctype: 'multipart/form-data',
      },
      spaceTile(
        { slug: s.slug, title: s.title, logo: s.logo },
        'large',
      ),
      h(DropField, {
        wants: 'file',
        name: 'logo',
        'aria-label': 'Logo',
        hint: 'PNG, JPEG, WebP or GIF',
        accept: LOGO_TYPES,
        required: true,
        sends: true,
      }),
      h('noscript', null, send('Upload')),
    ),
    s.logo
      ? h(
        Form,
        { as: 'div' },
        h(Button, { type: 'button', 'data-unlogo': '' }, 'Remove logo'),
        noteOf(note),
      )
      : noteOf(note),
  )

// What came of a press, under the button pressed.
let noteOf = (note?: Note) => said(note?.words, note?.refused)

// What the space's apps show of yaks.app, and what the Operator can use, each
// as a sentence: changing either is the Operator's (`space_set`,
// `machine_register`).
let marks = (s: SpaceSettings) => {
  let shown = [
    !s.paying || s.badge !== false ? 'show the Made with yaks.app badge' : '',
    s.paying && s.byline ? 'say Website by yaks.app at the foot' : '',
  ].filter(Boolean)
  return shown.length
    ? `Your apps ${shown.join(' and ')}. ` +
      'Anyone who signs up through the link counts as your invite.'
    : ''
}

let AND = new Intl.ListFormat('en')

let machinesSaid = (machines: SpaceView['machines'] = []) =>
  machines.length
    ? `The Operator can use ${
      AND.format(machines.map(({ name, browser }) =>
        `a ${browser ? 'browser' : 'computer'} called ${name}`
      ))
    }.`
    : ''

// Face recognition once an owner approved it, and its Turn off. Turning it on
// is an approval the Operator asks for when an app needs it.
let FACES_OFF = 'turn-off-face-recognition'
let facesCard = (note?: Note) => [
  h(
    Card,
    {
      title: 'Face recognition',
      subtitle: 'On. Apps in this space can match faces in photos.',
      empty: true,
      actions: h(MoreMenu, {
        as: Card.Action,
        id: 'face-recognition-menu',
        label: 'Face recognition',
        actions: {
          off: { label: 'Turn off…', opens: FACES_OFF, danger: true },
        },
      }),
    },
  ),
  dialog(
    FACES_OFF,
    'Turn off face recognition?',
    'The face templates kept in this space are deleted. Photos stay, and so do the names people confirmed.',
    (cancel) =>
      h(
        Form,
        { as: 'div' },
        noteOf(note),
        h(
          Form.Actions,
          null,
          h(Button, cancel, 'Cancel'),
          h(
            Button,
            { type: 'button', mod: 'danger', 'data-faces-off': '' },
            'Turn off',
          ),
        ),
      ),
  ),
]

/** Settings' ⋯ in the page's bar: deleting the space, which asks again on its
 * own page. */
export let settingsMenu = (slug: string, apex: string): El =>
  h(
    'div',
    { id: settingsSections.remove.id },
    h(MoreMenu, {
      id: 'space-settings-menu',
      label: 'More settings',
      actions: {
        remove: {
          label: 'Delete space…',
          href: `https://${apex}/space/${encodeURIComponent(slug)}/delete`,
          danger: true,
        },
      },
    }),
  )

// A space's Settings: its front page, name and address join the page's Save
// bar. Deleting it is in the bar's ⋯ (`settingsMenu`).
let settingsPage = (view: SpaceView, rows: SpaceRows): ReactNode => {
  let s = rows.settings
  let host = `${s.slug}.${view.apex}`
  let facts = [marks(s), machinesSaid(view.machines)].filter(Boolean)
  return [
    logoCard(s, rows.notes?.logo),
    saving(
      managePath('settings', s.slug),
      h(
        Card,
        heading(settingsSections.general),
        fieldsOf(
          labeled(
            settingsSections.home.id,
            settingsSections.home.title,
            h(
              Select,
              {
                id: settingsSections.home.id,
                name: 'home',
                'data-saved-home': s.home,
                'data-save-if-changed': '',
              },
              option('', 'Space dashboard (no app)', !s.home),
              rows.apps.map((a) =>
                option(a.slug, a.title || a.slug, a.slug == s.home)
              ),
            ),
            `What opens at ${host}.`,
          ),
          labeled(
            settingsSections.name.id,
            'Name',
            h(Field, {
              id: settingsSections.name.id,
              placeholder: 'e.g. Oak Street Church',
              name: 'title',
              maxlength: 60,
              value: named(s),
            }),
          ),
          labeled(
            settingsSections.address.id,
            settingsSections.address.title,
            addressBox(settingsSections.address.id, 'space', s.slug, view.apex),
            'Links to the old address keep working until someone else takes it.',
          ),
          facts.map((said) => h(Form.Hint, { key: said }, said)),
        ),
      ),
    ),
    ...s.faceRecognition ? facesCard(rows.notes?.faces) : [],
  ]
}

export let spaceSearch = (page: SpacePage): El | null =>
  page == 'domains'
    ? h(PageSearch, {
      label: 'Search your domains',
      items: '[data-owned-domain]',
    })
    : null

/** The page `view` names, drawn from `rows`. */
export let spacePageView = (
  view: SpaceView,
  rows: SpaceRows,
): ReactNode | (ReactNode | ReactNode[])[] =>
  view.page == 'settings'
    ? settingsPage(view, rows)
    : domainsPage(domainHost(rows.settings.slug), rows.apps, {
      domains: rows.domains ?? [],
      search: rows.search?.query,
      found: rows.search?.found,
      error: rows.search?.error,
      suggested: rows.suggested,
      accounts: rows.accounts,
      checkout: !!view.checkout,
      canBuy: rows.settings.included,
      renewed: view.renewed,
      ordered: view.ordered,
      notes: rows.notes,
      spaces: view.spaces,
    })
