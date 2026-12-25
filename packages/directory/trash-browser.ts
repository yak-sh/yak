/**
 * A space's Trash page in the browser: drawn from the space's rows
 * (./trash-view.ts), and here drawn again from the tab's page graph as they
 * move, such as an app put in the trash by the Operator. Restore writes
 * `restoreBinned` through the graph and takes the row off at once; a refusal
 * puts it back and says why.
 *
 * The view is `[data-view="trash"]`, saying what it draws for in
 * `data-trash-view` (`TrashView`).
 *
 * @module
 */
import { inPage } from '@yaks/ui/in-page'
import { fragment } from '@yaks/html/dom'
import type { Client } from '@yaks/client'
import { mint } from '@yaks/graph'
import { leaving, morph, PAGE } from '@yaks/ui/navigate'
import type { Note } from '@yaks/domains/pages'
import { refusal } from '@yaks/dashboard/page-feedback'
import { pageGraph } from '@yaks/dashboard/page-graph'
import {
  spacePagesWords,
  spaceSettings,
  spaceTrash,
} from '@yaks/dashboard/space-pages'
import {
  type TrashHeld,
  trashRows,
  type TrashView,
  trashView,
} from './trash-view.ts'

/** The Trash view. */
export let VIEW = '[data-view="trash"]'

// The rows the page carried for its first paint stay as they are.
let KEPT = { leave: (n: Node) => (n as Element).localName == 'script' }

/** Draw `root` again from the rows `held`; nothing until each is in. */
export let drawTrash = (
  root: HTMLElement,
  view: TrashView,
  held: TrashHeld,
): void => {
  let rows = trashRows(held)
  if (!rows) return
  let next = root.cloneNode(false) as HTMLElement
  next.append(fragment(root.ownerDocument, trashView(view, rows)))
  morph(root, next, KEPT)
}

/** Keep the Trash view `root` drawn from `graph`, and restore through it. The
 * answer lets go of it all. */
export let bindTrash = (
  root: HTMLElement,
  graph: Pick<Client, 'watch' | 'mutate'>,
): () => void => {
  let view = JSON.parse(root.dataset.trashView!) as TrashView
  let { space } = view
  let settings = graph.watch(spaceSettings(space))
  let trash = graph.watch(spaceTrash(space))
  let restoring = new Set<string>()
  let note: Note | undefined
  let draw = () =>
    drawTrash(root, view, {
      settings: settings.value,
      page: trash.value,
      note,
      restoring,
    })
  let click = async (e: Event) => {
    let item = (e.target as Element).closest<HTMLElement>('[data-restore]')
      ?.dataset.restore
    if (!item) return
    restoring.add(item)
    note = undefined
    draw()
    try {
      let [done] = await graph.mutate([{
        entity: { eid: mint() },
        restoreBinned: { space, item },
      }], { optimistic: false })
      let said = (done?.restoreBinned as { said?: string } | undefined)?.said
      note = { words: said ?? 'Saved.' }
    } catch (error) {
      note = {
        words: refusal(error, 'The request could not be completed. Try again.'),
        refused: true,
      }
    }
    restoring.delete(item)
    draw()
  }
  let all = [settings, trash]
  let off = all.map((w) => w.subscribe(draw))
  root.addEventListener('click', click)
  draw()
  return () => {
    root.removeEventListener('click', click)
    for (let stop of off) stop()
    for (let w of all) w.close()
  }
}

let start = (doc: Document = document) => {
  let bound = new Set<Element>()
  let each = () => {
    for (let root of doc.querySelectorAll<HTMLElement>(VIEW)) {
      if (bound.has(root)) continue
      bound.add(root)
      let { person } = JSON.parse(root.dataset.trashView!) as TrashView
      let stop = bindTrash(root, pageGraph([spacePagesWords], person))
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
