/**
 * The two page parts a domain's pages share with the signed-in pages around a
 * person's work (@yaks/dashboard/page-parts, which re-exports them): a page's
 * addressable section and words with a button that copies them.
 *
 * ```ts
 * import { section } from '@yaks/platform/page-section'
 * import { equal } from '@yaks/testing'
 *
 * equal(section('find', 'Find', 'search').keywords, 'search')
 * ```
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import { Copy } from '@yaks/ui/Copy'
import type { El } from '@yaks/ui/parts'

/** One addressable part of a page, for its markup and site search. */
export type PageSection = {
  id: string
  title: string
  keywords: string
  query: string
}
export let section = (
  id: string,
  title: string,
  keywords = '',
  query = '',
): PageSection => ({ id, title, keywords, query })

/** One thing to say, and a button that puts it on the clipboard. The words
 * are selectable on their own (`.Copy_Text` is `user-select: all`), so a
 * browser that ran no script still takes them in one gesture: the button is
 * all the page's script adds (yaks.app's pages.ts `copying`,
 * @yaks/dashboard/space-apps-browser), and it stays hidden until that script
 * shows it, because a button that does nothing is worse than no button. `what`
 * names the words to a screen reader. */
export let copyable = (said: Kids, what = ''): El =>
  h(Copy, { what: what || undefined, go: { hidden: true } }, said)
