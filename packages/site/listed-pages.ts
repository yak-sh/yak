// The apex's public pages as its lists name them: the crawler files
// (./crawlers.ts), site search, and the pages that say their own title from
// here.

/** A page as a list names it. */
export type Listed = { path: string; title: string; description: string }

// The apex's public pages, in the order a stranger should meet them. Every one
// is a file in `public/` served at an extensionless path, and this is the list
// the sitemap and `llms.txt` are both built from.
//
// `style-guide.html` is deliberately absent and carries `robots: noindex`
// instead: it is the design reference, public because it costs nothing to be,
// and a search result for it helps nobody.
export let SITE: string[] = [
  '/',
  '/churches',
  '/organizations',
  '/townships',
  '/games',
  '/clubs',
  '/superpowers',
  '/pricing',
  '/help',
  '/terms',
  '/privacy',
  '/acceptable-use',
  '/cookies',
]

// And the pages drawn on request (T-34477), which are pages of
// this site in every way but the one: there is no file under `public/` to read
// a title and a line back out of. So both are written here, beside the list
// they belong to, and the page reads them from this constant rather than the
// other way round.
export let GALLERY: Listed = {
  path: '/gallery',
  title: 'The gallery — yaks apps people have made',
  description:
    'Explore apps made with yaks.app. Try one out or make it your own.',
}

/** The integration directory's own words. */
export let INTEGRATIONS: Listed = {
  path: '/integrations',
  title: 'Integrations: services your yaks apps can call',
  description:
    'Outside services a yaks app can call, with how to access each one. ' +
    'yaks.app keeps connection credentials and sends them only to the service.',
}
