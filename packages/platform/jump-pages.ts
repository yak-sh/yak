/** Search the pages the router and the directory sidebar know how to open. */
import type { Destination } from '@yaks/ux/jump'
import { adminPages } from './admin-nav.ts'
import {
  ACCOUNT_VIEWS,
  admits,
  chatPath,
  managePath,
  type ManageView,
  renamed,
  SPACE_VIEWS,
  talkPath,
  viewTitles,
} from './routes.ts'
import type { Picked } from './side-rows.ts'
import { updatesAt } from './updates-view.ts'

import { connectAgent, newSections } from './agents-view.ts'
import { availableSection } from './connections-view.ts'
import { domainSections } from './domain-pages.ts'
import { presenceSection } from './friends-view.ts'
import { operatorSections } from './operator-settings-view.ts'
import type { PageSection } from './page-parts.ts'
import { billingSections, sellingSections } from './payment-view.ts'
import { inviteSection } from './people-view.ts'
import { openFirst, profileSections } from './profile-view.ts'
import { settingsSections } from './space-pages-view.ts'

type Page = Exclude<ManageView, 'versions'>

let sections: Partial<Record<Page, Record<string, PageSection>>> = {
  profile: profileSections,
  friends: { presenceSection },
  agents: { connectAgent },
  new: newSections,
  people: { inviteSection },
  connections: { availableSection },
  settings: settingsSections,
  domains: domainSections,
  billing: billingSections,
  selling: sellingSections,
  operator: operatorSections,
}

type Place = Pick<Picked, 'slug' | 'title'>

let scope = (space: Place | undefined, family: string) =>
  space
    ? { subtitle: space.title, space, family }
    : { subtitle: 'Your account' }

let updates = (title: string, href: string, space?: Place): Destination[] => [
  {
    title,
    href,
    group: 'Page',
    ...scope(space, 'updates'),
    keywords: `inbox notifications ${space?.slug ?? ''}`.trim(),
  },
  {
    title: 'Archived updates',
    href: updatesAt(href, { archived: true }),
    group: 'Page',
    ...scope(space, 'updates#archive'),
    keywords: `dismissed ${space?.slug ?? ''}`.trim(),
  },
]

/** `spaces` are the live spaces the person's sidebar offers (pickable). */
export let pageDestinations = (
  { signedIn, admin, spaces, shops }: {
    signedIn: boolean
    admin: boolean
    spaces: Picked[]
    shops: boolean
  },
): Destination[] => {
  if (!signedIn) return []
  let found = updates('All updates', talkPath('updates'))
  let page = (key: Page, href: string, space?: Place) => {
    let title = key == 'operator' ? 'Operator settings' : viewTitles[key]
    let keywords = [
      space?.slug,
      key == 'invite' && 'invite',
      sections[key] && 'settings',
      key == 'visits' && 'traffic analytics bots',
    ].filter(Boolean).join(' ')
    found.push({
      title,
      href,
      group: key == 'invite' ? 'Action' : 'Page',
      ...scope(space, key),
      keywords,
    })
    let parts = Object.values(sections[key] ?? {})
    if (key == 'profile' && spaces.filter((s) => s.owner).length > 1) {
      parts.push(openFirst)
    }
    for (let { title: name, id, query, keywords: words } of parts) {
      found.push({
        title: name,
        href: href + query + '#' + id,
        group: 'Section',
        ...scope(space, `${key}#${id}`),
        keywords: `${title} ${keywords} ${words}`.trim(),
      })
    }
  }
  for (let key of ACCOUNT_VIEWS) page(key, managePath(key))
  for (let { slug, title, operator, owner } of spaces) {
    let space = { slug, title: title || slug }
    const role = owner ? 'owner' : 'editor'
    for (let view of SPACE_VIEWS) {
      if (admits(view, role, { trashed: false, reading: true }) != 'page') {
        continue
      }
      if (view == 'selling' && !shops) continue
      let href = renamed({ view }, slug)
      if (view == 'dashboard') {
        found.push({
          title: space.title,
          group: 'Space',
          subtitle: viewTitles.dashboard,
          space,
          href,
          keywords: `dashboard ${slug}`,
        })
      } else if (view == 'updates') {
        found.push(...updates(viewTitles[view], href, space))
      } else {
        if (view == 'operator') {
          found.push({
            title: operator || 'Operator',
            group: 'Operator',
            ...scope(space, 'chat'),
            href: chatPath(slug),
            keywords: `chat new conversation ${slug}`,
          })
        }
        page(view, href, space)
      }
    }
  }
  if (admin) {
    for (let { title, href } of adminPages()) {
      found.push({ title, href, group: 'Admin', keywords: 'directory' })
    }
  }
  return found
}
