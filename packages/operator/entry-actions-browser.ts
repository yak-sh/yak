/**
 * Answers the presses of a conversation's line menus (./entry-actions.ts)
 * that only the page can: Reply attaches a reference to the line,
 * Copy link copies where the line is, and Hide or Restore marks its entries.
 * Copy is the menu's own (@yaks/ux/context-menu-browser).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { createElement as h } from 'react'
import { fragment } from '@yaks/html/dom'
import { Menu } from '@yaks/ui/Menu'
import { selectionAction } from '@yaks/ux/context-menu-browser'
import type { ReplyReference } from './entry-actions.ts'

/** What the page does for a line's press. */
export type EntryPage = {
  /** Attach the original message or a passage selected from it. */
  quote: (quote: ReplyReference) => void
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
  let reply = (id: string, text: string) => {
    try {
      page.quote({ id, text })
    } catch (error) {
      page.failure('The message could not be attached. Try again.')(error)
    }
  }
  selectionAction(
    doc,
    page.signal,
    () =>
      fragment(
        doc,
        h(Menu.Popover, {}, h(Menu.Item, { type: 'button' }, 'Quote reply')),
      ).firstElementChild as HTMLElement,
    (menu, text) => {
      let id = menu.querySelector<HTMLElement>('[data-entry-quote]')?.dataset
        .entryQuote
      return id ? () => reply(id, text) : undefined
    },
  )
  doc.addEventListener('click', async (e) => {
    let pressed = (e.target as Element).closest?.(
      '[data-entry-quote], [data-entry-link], [data-entry-archive]',
    ) as HTMLElement | null
    if (!pressed) return
    let { entryQuote, entryLink, entryArchive } = pressed.dataset
    if (entryQuote) {
      // The words are the menu's own Copy's.
      let text = pressed.closest('[role="menu"]')
        ?.querySelector<HTMLElement>('[data-copy]')?.dataset.copy ?? ''
      return reply(entryQuote, text)
    }
    if (entryLink) {
      try {
        await navigator.clipboard.writeText(page.link(entryLink))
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
