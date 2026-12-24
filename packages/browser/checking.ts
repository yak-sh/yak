// An agent's check says it is one in the address it opens.

// A visit is nobody's when its link names the fleet's own checks as its
// source (`utm_source=agent-check`): an agent checking a live page, through a
// browser or a script that says it is one, tags its visit so, and the funnel
// counts what it does apart from a person's (@yaks/visits/funnel-step), while the
// page's report door files only the server failures it met.
export let CHECK = 'agent-check'

/// checking('https://yaks.app/vale/') -> 'https://yaks.app/vale/?utm_source=agent-check'
/// checking('https://yaks.app/T-9?q=a%20b#top') -> 'https://yaks.app/T-9?q=a%20b&utm_source=agent-check#top'
/// checking('https://yaks.app/?utm_source=meta') -> 'https://yaks.app/?utm_source=meta'
/** The address an agent's check opens: tagged as the fleet's (`CHECK`),
 * unless it names a source of its own, its own words otherwise kept. */
export let checking = (href: string): string => {
  let url = new URL(href)
  if (url.searchParams.has('utm_source')) return url.href
  url.search = `${url.search || '?'}${url.search ? '&' : ''}utm_source=${CHECK}`
  return url.href
}
