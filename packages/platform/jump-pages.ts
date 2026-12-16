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

let updates = (scope: string, title: string, href: string): Destination[] => {
  let group = `Page · ${scope}`
  return [
    { title, href, group, keywords: 'inbox notifications' },
    {
      title: 'Archived updates',
      href: updatesAt(href, { archived: true }),
      group,
      keywords: 'dismissed',
    },
  ]
}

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
  let found = updates('Your account', 'All updates', talkPath('updates'))
  let page = (key: Page, href: string, group: string, extra = '') => {
    let title = key == 'operator' ? 'Operator settings' : viewTitles[key]
    let keywords = [
      extra,
      sections[key] && 'settings',
      key == 'visits' && 'traffic analytics bots',
    ].filter(Boolean).join(' ')
    found.push({ title, href, group: `Page · ${group}`, keywords })
    let parts = Object.values(sections[key] ?? {})
    if (key == 'profile' && spaces.filter((s) => s.owner).length > 1) {
      parts.push(openFirst)
    }
    for (let { title: name, id, query, keywords: words } of parts) {
      found.push({
        title: name,
        href: href + query + '#' + id,
        group: `${title} · ${group}`,
        keywords: `${keywords} ${words}`.trim(),
      })
    }
  }
  for (let key of ACCOUNT_VIEWS) page(key, managePath(key), 'Your account')
  for (let { slug, title, operator, owner } of spaces) {
    let name = title || slug
    const role = owner ? 'owner' : 'editor'
    for (let view of SPACE_VIEWS) {
      if (admits(view, role, { trashed: false, reading: true }) != 'page') {
        continue
      }
      if (view == 'selling' && !shops) continue
      let href = renamed({ view }, slug)
      if (view == 'dashboard') {
        found.push({
          title: name,
          group: 'Space',
          href,
          keywords: `dashboard ${slug}`,
        })
      } else if (view == 'updates') {
        found.push(...updates(name, viewTitles[view], href))
      } else {
        if (view == 'operator') {
          found.push({
            title: operator || 'Operator',
            group: `Operator · ${name}`,
            href: chatPath(slug),
            keywords: `chat new conversation ${slug}`,
          })
        }
        page(view, href, name, slug)
      }
    }
  }
  if (admin) {
    for (let { title, href } of adminPages()) {
      found.push({ title, href, group: 'Admin', keywords: 'directory' })
    }
  }
  return found.map((row) => ({ ...row, subtitle: row.href }))
}
