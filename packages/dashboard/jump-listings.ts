import { type Destination, listed, ranked } from '@yaks/ux/jump'
import { prepare } from '@yaks/fts/terms'
import type { Host } from '@yaks/platform/host'
import { pageAt, publisherAt } from '@yaks/platform/routes'

type Publisher = { title: string; slug: string }
type App = {
  title: string
  name: string
  about: string
  at: string
  space: Publisher
}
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
  ...pages.apps.map(({ title, name, about, space }) => ({
    title: title || name,
    subtitle: about || space.title || space.slug,
    href: pageAt(name, host),
    group: 'Gallery',
    keywords: [name, space.title, space.slug].join(' '),
  })),
  ...pages.apps.filter((a) => openable(a, host)).map((
    { title, name, at, about, space },
  ) => ({
    title: title || name,
    subtitle: about || space.title || space.slug,
    href: at,
    group: 'App',
    keywords: [name, space.title, space.slug].join(' '),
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
  let hits = listed(q, [
    ...pages,
    ...integrations.map(({ name, title, tagline }) => ({
      title: title || name,
      subtitle: tagline,
      href: `${path}#${encodeURIComponent(name)}`,
      group: 'Integration',
      keywords: name,
    })),
  ])
  let { rank } = prepare(q)
  return ranked(q, hits).map(({ title, subtitle, href, group, keywords }) => ({
    title,
    subtitle,
    href,
    group,
    rank: rank(title, subtitle, group, keywords),
  }))
}
