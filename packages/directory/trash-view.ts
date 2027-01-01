/**
 * A space's Trash page (`/manage/<space>/trash`), drawn from rows
 * (@yaks/dashboard/space-pages `binned`): each app, domain and phone number in
 * its trash, with Restore, and for a domain or a number the page that gives it
 * up for good. The server draws it for the first paint, and the browser draws
 * it again as the rows move (./trash-browser.ts).
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { Button, Card, type El, Rows } from '@yaks/ui/parts'
import { Search } from '@yaks/ui/Search'
import { perUnit } from '@yaks/text/money'
import type { Bundle } from '@yaks/graph'
import type { Note } from '@yaks/domains/pages'
import { empty, said } from '@yaks/dashboard/page-parts'
import { type Binned, binnedOf, settingsOf } from '@yaks/dashboard/space-pages'

/** What the page says beside the rows: whose it is, which space (by eid) and
 * the platform's apex. */
export type TrashView = { person: string; space: string; apex: string }

/** The rows the page is drawn from, once each is in, and what the page holds
 * beside them: what a press came to, and what is being restored. */
export type TrashHeld = {
  settings: Bundle[]
  page?: Bundle[]
  note?: Note
  restoring?: Set<string>
}

/** What the page draws: the space's address, what its trash holds, and what
 * the last press came to. */
export type TrashRows = { slug: string; binned: Binned[]; note?: Note }

/** What the page is drawn from, of `held`; undefined until each row it needs
 * is in. */
export let trashRows = (held: TrashHeld): TrashRows | undefined => {
  let settings = settingsOf(held.settings)
  if (!settings || !held.page) return undefined
  return {
    slug: settings.slug,
    binned: binnedOf(held.page).filter((b) => !held.restoring?.has(b.item)),
    note: held.note,
  }
}

/** The search over what the trash holds. */
export let trashSearch = (): El =>
  h(Search, { label: 'Search trash', items: '.Rows > li' })

let kinds: Record<Binned['kind'], string> = {
  app: 'App',
  domain: 'Domain',
  number: 'Phone number',
}

// One app, domain or number in the trash: what it is, Restore, and for a
// domain or a number the page that gives it up for good.
let binnedRow = (view: TrashView, slug: string, b: Binned) =>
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
        `${kinds[b.kind]} · ${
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
          `https://${view.apex}/space/${slug}/confirm/${b.kind}erase/${b.item}`,
        quiet: true,
      }, b.kind == 'domain' ? 'Release forever…' : 'Return forever…'),
    ),
  )

/** The page `view` names, drawn from `rows`. */
export let trashView = (view: TrashView, rows: TrashRows): ReactNode => {
  let { binned } = rows
  let note = said(rows.note?.words, rows.note?.refused)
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
      subtitle: [
        'You can restore anything here until its date.',
        binned.some((b) => b.kind == 'number') &&
        ' Numbers stop taking calls and texts, and still cost their monthly price until returned to the phone company. Restoring a number brings back its assignment.',
      ],
    },
    note,
    h(
      Rows,
      { as: 'ul' },
      binned.map((b) => binnedRow(view, rows.slug, b)),
    ),
  )
}
