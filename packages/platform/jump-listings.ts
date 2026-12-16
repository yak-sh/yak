import { type Destination, ranked } from '@yaks/ux/jump'
import { matches } from '@yaks/ux/search'
import type { Host } from './host.ts'
import { pageAt, publisherAt } from './routes.ts'

type Publisher = { title: string; slug: string }
type App = { title: string; name: string; about: string; at: string }
type Skill = {
  title: string
  description: string
  published: { name: string; about: string }
}
type Service = { name: string; title?: string; tagline?: string }

/** The public pages published by a space. The listing page stays available
 * even when only members may open the app itself. */
export let publishedPages = <A extends App>(
  host: Host,
  pages: {
    apps: A[]
    skills: { skill: Skill }[]
    spaces: Publisher[]
  },
  openable: (app: A, host: Host) => boolean,
  skillAt: (name: string, host: Host) => string,
): Destination[] => [
  ...pages.apps.map(({ title, name, about }) => ({
    title: title || name,
    subtitle: about,
    href: pageAt(name, host),
    group: 'Gallery',
    keywords: name,
  })),
  ...pages.apps.filter((a) => openable(a, host)).map((
    { title, name, at, about },
  ) => ({
    title: title || name,
    subtitle: about,
    href: at,
    group: 'App',
    keywords: name,
  })),
  ...pages.skills.map(({ skill: { title, description, published } }) => ({
    title: title || published.name,
    subtitle: published.about || description,
    href: skillAt(published.name, host),
    group: 'Skill',
    keywords: published.name,
  })),
  ...pages.spaces.map(({ title, slug }) => ({
    title: title || slug,
    href: publisherAt(slug, host),
    group: 'Publisher',
    keywords: slug,
  })),
]

/** Search the public pages and the integration directory's individual cards.
 * Keep aliases on the server. */
export let listingResults = (
  q: string,
  pages: Destination[],
  integrations: Service[],
  path: string,
): Destination[] => {
  let hits = pages.filter((r) =>
    matches(q, r.title, r.subtitle, r.group, r.keywords)
  )
  for (let { name, title, tagline } of integrations) {
    if (matches(q, name, title, tagline, 'Integration')) {
      hits.push({
        title: title || name,
        subtitle: tagline,
        href: `${path}#${encodeURIComponent(name)}`,
        group: 'Integration',
      })
    }
  }
  return ranked(q, hits).map(({ title, subtitle, href, group }) => ({
    title,
    subtitle: subtitle || href,
    href,
    group,
  }))
}
