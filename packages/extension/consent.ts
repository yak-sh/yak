// A site is a page's origin, `https://example.com`. The extension may use
// every site from its install, and the person may keep one from it in
// Chrome's site-access menu: that is Chrome's to say (`chrome.permissions`,
// asked about with `pattern`), and nothing here keeps a copy of it.

/// site('https://example.com/a?b#c') -> 'https://example.com'
/// site('chrome://newtab/') -> null
/// site('not a url') -> null
/** The site a page's address is on, or null for a page that is not on the
 * web (the browser's own pages, files, extensions). */
export let site = (url: string): string | null => {
  try {
    let u = new URL(url)
    return u.protocol == 'https:' || u.protocol == 'http:' ? u.origin : null
  } catch {
    return null
  }
}

/// host('https://example.com') -> 'example.com'
/** A site as a person reads it. */
export let host = (site: string): string => new URL(site).host

/// pattern('https://example.com') -> 'https://example.com/*'
/** The match pattern Chrome grants a site's permission under. */
export let pattern = (site: string): string => `${site}/*`
