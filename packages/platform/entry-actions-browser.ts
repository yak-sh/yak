/**
 * Answers the presses of a conversation's line menus (./entry-actions.ts)
 * that only the page can: Quote puts the line's words in the page's box,
 * Copy link copies where the line is, and Hide or Restore marks its entries.
 * Copy is the menu's own (@yaks/ux/context-menu-browser).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { quoted } from './entry-actions.ts'

/** What the page does for a line's press. */
export type EntryPage = {
  /** Put `quote` in the box, after what is typed there. */
  quote: (quote: string) => void
  /** Where the line `id` is, as an address to share. */
  link: (id: string) => string
  /** Write `bundles`, which hide or restore entries, and show what came. */
  archive: (bundles: Bundle[]) => Promise<unknown>
  /** Say a press failed, and why. */
  failure: (say: string) => (error: unknown) => void
  signal: AbortSignal
}

/** Answer the presses of every line's menu in `doc` until `page.signal`. */
export let entryPresses = (doc: Document, page: EntryPage): void => {
  doc.addEventListener('click', async (e) => {
    let pressed = (e.target as Element).closest?.(
      '[data-entry-quote], [data-entry-link], [data-entry-archive]',
    ) as HTMLElement | null
    if (!pressed) return
    let { entryQuote, entryLink, entryArchive } = pressed.dataset
    let id = entryQuote ?? entryLink
    if (id) {
      // The words are the menu's own Copy's.
      let text = pressed.closest('[role="menu"]')
        ?.querySelector<HTMLElement>('[data-copy]')?.dataset.copy ?? ''
      try {
        if (entryQuote) page.quote(quoted(text, page.link(id)))
        else await navigator.clipboard.writeText(page.link(id))
      } catch (error) {
        page.failure('The conversation text could not be copied. Try again.')(
          error,
        )
      }
      return
    }
    let restore = pressed.hasAttribute('data-entry-restore')
    try {
      await page.archive(
        entryArchive!.split(',').map((eid) => ({
          entity: { eid },
          archived: restore ? null : {},
        })),
      )
    } catch (error) {
      if (!page.signal.aborted) {
        page.failure('The conversation entry could not be updated. Try again.')(
          error,
        )
      }
    }
  }, { signal: page.signal })
}
