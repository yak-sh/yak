import { Search as PageSearch } from '@yaks/ui/Search'
import { type El, Select } from '@yaks/ui/parts'
/**
 * A space's Settings, Domains and Trash pages (`/manage/<space>/settings`,
 * `…/domains`, `…/trash`), drawn from rows (./space-pages.ts): the space's
 * settings, its domains and its trash, and the apps it holds, as the side
 * lists them (./side-rows.ts). What the page says beside the rows
 * (`SpaceView`) is what changes only by leaving it. The server draws it for
 * the first paint, and the browser draws it again as the rows move
 * (./space-pages-browser.ts).
 *
 * @module
 */
import { perUnit } from '@yaks/text/money'
import { createElement as h, type ReactNode } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Check } from '@yaks/ui/Check'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Rows } from '@yaks/ui/Rows'
import {
  type DomainOffer,
  domainsPage,
  type Note,
  type Notes,
} from '@yaks/domains/pages'
import {
  addressBox,
  empty,
  fieldsOf,
  heading,
  labeled,
  MOVES,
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
  type Binned,
  binnedOf,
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
  faces: PageSection
  remove: PageSection
} = {
  logo: section('logo', 'Logo', 'icon image'),
  general: section('general', 'General', 'branding badge byline'),
  home: section('your-home', 'Front page', 'home app'),
  name: section('space-title', 'Space name', 'rename'),
  address: section('your-address', 'Address', 'subdomain slug'),
  faces: section('face-recognition', 'Face recognition'),
  remove: section('delete-this-space', 'Delete this space', 'remove'),
}

/** Which of a space's pages. */
export type SpacePage = 'settings' | 'domains' | 'trash'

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
  binned?: Binned[]
  search?: Search
  /** The domains suggested for the space so far, and whether the fresh
   * ones are in. */
  suggested?: { found: DomainOffer[]; error?: string; ready: boolean }
  notes?: Notes
}

/** The rows `root` is drawn from, once each is in, and what the page holds
 * beside them: the search typed, what came of each press, and the trash
 * being restored. */
export type Held = {
  settings: Bundle[]
  apps: Bundle[]
  page?: Bundle[]
  offers?: Bundle[]
  /** The domains suggested for the space: the last kept, then fresh. */
  suggested?: Bundle[]
  /** Whether `suggested` is the fresh answer, not the last kept. */
  suggestedFresh?: boolean
  query?: string
  notes?: Notes
  restoring?: Set<string>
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
    binned: binnedOf(page).filter((b) => !held.restoring?.has(b.item)),
    search,
    suggested: {
      found: [],
      ...held.suggested && suggestionsOf(held.suggested),
      ready: !!held.suggestedFresh,
    },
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
      h(Field, {
        type: 'file',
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

// Settings' line at the foot of a paid space's pages (@yaks/serving/woven
// `bylineOf`). The hidden field says the box was on the form, so leaving it
// unticked takes the line off.
let bylineCheck = (s: SpaceSettings) =>
  h(
    Check,
    null,
    h(Form.Hidden, { name: 'byline', value: '' }),
    h(Check.Input, {
      type: 'checkbox',
      name: 'byline',
      value: 'on',
      checked: s.byline,
    }),
    'Show “Website by yaks.app” at the foot of your site',
    h(
      Check.Note,
      null,
      ' A small line linking to yaks.app, for visitors who would like a site like yours. Whoever follows it and signs up counts as your invite, as with the badge.',
    ),
  )

let badgeCheck = (s: SpaceSettings) =>
  h(
    Check,
    null,
    h(Form.Hidden, { name: 'badge', value: '' }),
    h(Check.Input, {
      type: 'checkbox',
      name: 'badge',
      value: 'on',
      checked: s.badge !== false,
    }),
    'Show the “Made with yaks.app” badge on apps at yaks.app addresses',
    h(
      Check.Note,
      null,
      ' Whoever follows it and signs up, then or later, counts as your invite: once they build their first app, this space gets one more free month of the Plus plan.',
    ),
  )

let recognition = (view: SpaceView, slug: string, enabled: boolean) =>
  saving(
    managePath('settings', slug),
    h(
      Card,
      heading(settingsSections.faces),
      h(
        'p',
        null,
        'Face recognition creates biometric face templates to find and group matching faces in this space. The person or organization operating this space controls how the feature is used. yaks.app processes face recognition data on your space’s documented instructions and keeps templates within the space.',
      ),
      h(
        'p',
        null,
        'By turning this on, I confirm I’m authorized to act for this space. Before processing anyone’s face, I will make sure our use is lawful, give the required notices, and obtain and document any required consent or written release. I will follow our retention and deletion schedule and honor privacy requests. Turning this on does not give consent on behalf of anyone in a photo.',
      ),
      h(
        'a',
        { href: `https://${view.apex}/terms#face-recognition` },
        'Terms of service',
      ),
      h(
        Check,
        null,
        h(Form.Hidden, { name: 'faceRecognition', value: '' }),
        h(Check.Input, {
          type: 'checkbox',
          name: 'faceRecognition',
          value: 'on',
          checked: enabled,
        }),
        'Turn on face recognition',
      ),
    ),
  )

let machineCard = (machines: NonNullable<SpaceView['machines']>) =>
  h(
    Card,
    { title: 'Machines' },
    h(
      Rows,
      { as: 'ul' },
      machines.map(({ id, name, browser }) =>
        h(
          Rows.Item,
          { as: 'li', key: id },
          h(
            Rows.Main,
            null,
            h(Rows.Name, null, name),
            browser ? h(Rows.Meta, null, 'Browser') : null,
          ),
        )
      ),
    ),
  )

// A space's Settings: its name, address, home app and branding
// join the page's Save bar. Deleting asks again on its own page.
let settingsPage = (view: SpaceView, rows: SpaceRows): ReactNode => {
  let s = rows.settings
  let host = `${s.slug}.${view.apex}`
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
            `Choose what opens at ${host}, then save your changes.`,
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
            [
              MOVES,
              ' ',
              h(
                'a',
                { href: managePath('domains', s.slug) },
                'Manage custom domains',
              ),
              '.',
            ],
          ),
          h(
            Check,
            null,
            h(Form.Hidden, { name: 'publicName', value: '' }),
            h(Check.Input, {
              type: 'checkbox',
              name: 'publicName',
              value: 'on',
              checked: s.publicName,
            }),
            'Show the space name when no apps are publicly listed.',
          ),
          s.paying ? badgeCheck(s) : null,
          s.paying ? bylineCheck(s) : null,
        ),
      ),
    ),
    ...(view.machines?.length ? [machineCard(view.machines)] : []),
    recognition(view, s.slug, !!s.faceRecognition),
    h(
      Card,
      {
        mod: 'danger',
        ...heading(settingsSections.remove),
        subtitle:
          'Its apps, people and data stay in the trash for 30 days, then are erased for good.',
        empty: true,
        actions: h(Card.Action, {
          href: `https://${view.apex}/space/${
            encodeURIComponent(s.slug)
          }/delete`,
        }, 'Delete space…'),
      },
    ),
  ]
}

// One app, domain or number in the trash: what it is, Restore, and for a
// domain or a number the page that gives it up for good.
let binnedRow = (view: SpaceView, s: SpaceSettings, b: Binned) =>
  h(
    Rows.Item,
    { as: 'li', key: b.item },
    h(
      Rows.Main,
      null,
      h(Rows.Name, { as: 'span' }, b.name),
      h(
        Rows.Meta,
        null,
        `${
          b.goes
            ? `Erased for good on ${b.goes}`
            : 'Kept until you restore or erase it'
        }${b.monthly ? ` · ${perUnit(b.monthly, 'month')}` : ''}`,
      ),
    ),
    h(
      Rows.Actions,
      null,
      h(Button, { type: 'button', 'data-restore': b.item }, 'Restore'),
      b.kind == 'app' ? null : h(Button, {
        as: 'a',
        href:
          `https://${view.apex}/space/${s.slug}/confirm/${b.kind}erase/${b.item}`,
        quiet: true,
      }, b.kind == 'domain' ? 'Release forever…' : 'Return forever…'),
    ),
  )

let trashPage = (view: SpaceView, rows: SpaceRows): ReactNode => {
  let binned = rows.binned ?? []
  let note = noteOf(rows.notes?.trash)
  if (!binned.length) {
    return [
      note,
      empty(
        'Trash is empty',
        h(
          'p',
          null,
          'Deleted apps and released phone numbers stay in the trash for 30 days, then are erased for good. Removed domains stay until you restore or release them.',
        ),
      ),
    ]
  }
  return h(
    Card,
    {
      title: 'Trash',
      subtitle:
        'You can restore anything here until its date. Numbers stop taking calls and texts, and still cost their monthly price until returned to the phone company. Restoring a number brings back its assignment.',
    },
    note,
    h(
      Rows,
      { as: 'ul' },
      binned.map((b) => binnedRow(view, rows.settings, b)),
    ),
  )
}

export let spaceSearch = (page: SpacePage): El | null =>
  page == 'trash'
    ? h(PageSearch, { label: 'Search trash', items: '.Rows > li' })
    : page == 'domains'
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
    : view.page == 'trash'
    ? trashPage(view, rows)
    : domainsPage(domainHost(rows.settings.slug), rows.apps, {
      domains: rows.domains ?? [],
      search: rows.search?.query,
      found: rows.search?.found,
      error: rows.search?.error,
      suggested: rows.suggested,
      checkout: !!view.checkout,
      canBuy: rows.settings.included,
      renewed: view.renewed,
      ordered: view.ordered,
      notes: rows.notes,
      spaces: view.spaces,
    })
