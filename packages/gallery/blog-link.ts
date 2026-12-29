// The site's footers name the blog; a page is served with that link only while
// the home app publishes a blog index, which it does while a post is posted.
import type { App } from '@yaks/platform/directory-types'

let LINK = /<li>\s*<a\b[^>]*\shref="\/blog"[^>]*>[^<]*<\/a\s*>\s*<\/li>\s*/g

/**
 * A page's markup for a home app publishing at these paths.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let foot = '<ul><li><a href="/blog">Blog</a></li><li><a href="/help">Help</a></li></ul>'
 * assertEquals(blogLinked(foot, ['blog', 'blog/first']), foot)
 * assertEquals(blogLinked(foot, []), '<ul><li><a href="/help">Help</a></li></ul>')
 * ```
 */
export let blogLinked = (
  html: string,
  publishing: App['publishing'],
): string => publishing?.includes('blog') ? html : html.replace(LINK, '')
