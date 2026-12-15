import type { Destination } from '@yaks/ux/jump'

type Page = { path: string; title: string; description: string }
type Guide = Omit<Page, 'path'> & { slug: string; brief: string }

let name = (path: string) =>
  path.slice(1).replace(/[-/]/g, ' ').replace(/^./, (c) => c.toUpperCase()) ||
  'Home'

/** Public destinations come from the site's routes and the guide's own
 * contents. A new subject brings its title, search terms and canonical URL. */
export let publicPages = (
  paths: string[],
  pages: Page[],
  guide: Guide[],
  pathOf: (slug: string) => string,
): Destination[] => [
  ...[...new Set([...paths, '/style-guide'])].map((href) => ({
    title: name(href),
    href,
    group: 'Page',
  })),
  ...pages.map(({ title, path, description }) => ({
    title: title.split(' · ')[0],
    href: path,
    group: path.startsWith('/docs') ? 'Docs' : 'Page',
    keywords: `${name(path)} ${description}`,
  })),
  ...guide.map(({ title, slug, brief, description }) => ({
    title,
    href: pathOf(slug),
    group: 'Docs',
    keywords: `${slug} ${brief} ${description}`,
  })),
]
