/**
 * Updates' card actions in the browser (@yaks/inbox `bindActions`), taken in
 * a page graph the host hands in on each page the navigator lays in, so a
 * write still pending when the page changes lands all the same.
 *
 * @module
 */
import { bindActions } from '@yaks/inbox/actions-browser'
import { leaving, PAGE } from '@yaks/ui/navigate'
import type { Client } from '@yaks/client'

/** Take the card actions of `doc` and of each page later laid into it, in the
 * graph of the person each set of cards is scoped to. */
export let bindCardActions = (
  doc: Document,
  graph: (person: string) => Client,
): void => {
  let page = () => {
    for (
      let root of doc.querySelectorAll<HTMLElement>('[data-inbox-actions]')
    ) {
      bindActions(root, graph(root.dataset.inboxScope!), leaving(doc))
    }
  }
  page()
  doc.addEventListener(PAGE, page)
}
