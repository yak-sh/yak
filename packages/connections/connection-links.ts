/** Search destinations of a space's connections. @module */
import type { Destination } from '@yaks/ux/jump'
import type { Space } from '@yaks/platform/directory-types'
import { managePath } from '@yaks/platform/routes'
import {
  type Connections,
  integrationsOf,
  mcpKey,
  openedOn,
  serviceKey,
} from './connections-page.ts'

/** Links to the same dialogs as the Connections page's cards. */
export let connectionLinks = (
  space: Pick<Space, 'slug' | 'title'>,
  page: Connections,
): Destination[] => {
  let name = space.title || space.slug
  let path = managePath('connections', space.slug)
  let link = (key: string, title: string, ...tags: string[]) => ({
    title,
    href: openedOn(path, key),
    group: 'Connection',
    space: { slug: space.slug, title: name },
    subtitle: name,
    keywords: [space.slug, ...tags].join(' '),
  })
  return [
    ...integrationsOf(page).map((one) =>
      link(
        one.eid,
        [one.face.title, one.title || one.account].filter(Boolean).join(' · '),
        one.integration,
        ...one.apps.map((a) => a.title),
      )
    ),
    ...page.borrowed.map((b) =>
      link(b.eid, b.face.title, b.integration, b.lender, b.app.title)
    ),
    ...page.services.map((s) => link(serviceKey(s.name), s.name)),
    ...(page.mcp?.servers ?? []).map((s) =>
      s.service
        ? link(mcpKey(s), s.service.title, s.service.name, s.service.tagline)
        : link(mcpKey(s), s.name, 'MCP server')
    ),
  ]
}
