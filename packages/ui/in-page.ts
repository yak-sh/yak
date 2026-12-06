/**
 * Whether this module runs in a browser page: a document at an address. A
 * script that binds a page as it loads starts only then. A document alone is
 * not a page: the terminal's (@yaks/browse/tui/doc) stays installed for its
 * process, and a test lends one to draw into, neither at an address.
 *
 * ```ts
 * import { inPage } from '@yaks/ui/in-page'
 * import { equal } from '@yaks/testing'
 *
 * equal(inPage(), false)
 * ```
 */
export let inPage = (): boolean =>
  typeof document != 'undefined' && typeof location != 'undefined'
