/**
 * The frame the platform admin's pages are drawn in.
 *
 * @module
 */
import { type Reading } from './admin-directory-view.ts'
import {
  cloneElement,
  createElement as h,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Head } from '@yaks/ui/parts'
import type { Refined } from '@yaks/ux/refine-form'
import { esc } from '@yaks/html/escape'
import { markup } from '@yaks/html'
import { shell } from '@yaks/site/document'
import { adminFrame, deskFrame, FRAMED } from '@yaks/dashboard/frame'
import { LIVE } from '@yaks/web/picture'
import { icons } from '@yaks/dashboard/icons'
import {
  type AdminPage,
  adminPages,
  type AdminView,
  isList,
} from '@yaks/dashboard/admin-nav'
import { url } from '@yaks/platform/host'
import type { Item } from '@yaks/dashboard/places'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { brand } from '@yaks/site/mascot'

/** The desk: the lists down the side, each with how many it holds, the funnel
 * below them, the invites with how many signed up through one, and the
 * visitors' builds with how many there have been. */
export let desk = (
  d: Reading,
  heading: string | { title: string; tabs?: ReactNode; search?: ReactNode },
  current: AdminPage | null,
  body: ReactNode,
  kicker: ReactNode = null,
  status = 200,
): Response => {
  let { title, tabs, search } = typeof heading == 'string'
    ? { title: heading }
    : heading
  // The bar's filter is drawn as the address asks it.
  if (isValidElement(search)) {
    search = cloneElement(search as ReactElement<Refined>, d.refined)
  }
  let nav = adminPages(d.tests).map(({ key, href, icon, title }): Item => ({
    href,
    icon: icons[icon],
    label: title,
    names: title,
    // Each list is a census read. A press draws its frame at once.
    held: false,
    count: isList(key) || key == 'invites' || key == 'builds'
      ? d.counts[key]
      : undefined,
    current: current == key,
  }))
  return shell(
    d.env,
    esc(title),
    null,
    status,
    markup(deskFrame({
      sidebar: h(Sidebar, {
        label: 'Directory',
        brand: brand(url(d.env)),
        home: url(d.env, '/'),
        sections: [{ id: 'side-directory', label: 'Directory', items: nav }],
      }),
      title,
      sub: 'Admin',
      search,
      tabs,
      actions: search && kicker,
      head: h(
        Head,
        { [LIVE]: '', className: 'Desk_Head' },
        kicker,
        h(Head.Title, { mod: 'page' }, title),
      ),
      content: body,
      class: 'Directory_Content',
      framed: [adminFrame],
    })),
    { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' },
    FRAMED,
    '',
    { skin: d.skin },
  )
}

/** A page read and drawn elsewhere, on the desk. */
export let drawnOn = (
  d: Reading,
  key: AdminPage,
  view: AdminView,
): Response => desk(d, view, key, view.body, null, view.status)
