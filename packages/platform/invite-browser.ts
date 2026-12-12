/**
 * The Invite page in the browser (D-475 step 5): its view,
 * `[data-view="invite"]`, kept drawn from the tab's page graph
 * (./invite-binding.ts `bindInvite`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { leaving, PAGE } from '@yaks/ui/navigate'
import { accountWords } from './account-rows.ts'
import { bindInvite } from './invite-binding.ts'
import { INVITE_BODY, type InviteView } from './invite-view.ts'
import { pageGraph } from './page-graph.ts'
import { sideWords } from './side-rows.ts'

export { bindInvite, drawInvite, type Sharer } from './invite-binding.ts'

/** The Invite view. */
export let VIEW = '[data-view="invite"]'

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.getAttribute(INVITE_BODY)!) as InviteView
      let stop = bindInvite(
        root,
        pageGraph([accountWords, sideWords], person),
      )
      leaving(doc).addEventListener('abort', () => {
        bound.delete(root)
        stop()
      }, { once: true })
    }
  }
  each()
  doc.addEventListener(PAGE, each)
}

if (inPage()) start()
