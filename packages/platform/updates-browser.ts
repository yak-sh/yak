// Updates' card actions on yaks.app (@yaks/inbox `bindActions`), taken in the
// tab's page graph (./page-graph.ts) on each page the navigator lays in, so a
// write still pending when the page changes lands all the same; and the
// sidebar drawn from the same graph (./side-browser.ts).
import { bindHighlights } from '@yaks/ux/highlight'
import { handoffScreen } from './screen-browser.ts'
import { bindSidebar, sidebar } from '@yaks/ux/sidebar-browser'
import { uxDoc } from '@yaks/ux/vocab'
import { inPage } from '@yaks/ui/in-page'
import { actionWords, bindActions } from '@yaks/inbox/actions-browser'
import { leaving, PAGE } from '@yaks/ui/navigate'
import { pageGraph } from './page-graph.ts'
import { waitingWords } from './update-waiting.ts'
import { sideWords } from './side-rows.ts'
import { spacePagesWords } from './space-pages.ts'
import { bindSide } from './side-browser.ts'

const BOUND = Symbol.for('@yaks/platform/updates-browser')

let start = (doc: Document & { [BOUND]?: boolean }) => {
  if (doc[BOUND]) return
  doc[BOUND] = true
  // pageGraph reads the server's boot rows. Do it once per person, never
  // in the path from pressing a link to painting the next frame.
  let owner: string, client: ReturnType<typeof pageGraph>
  let graph = (person: string) => {
    if (owner != person) {
      client = pageGraph(
        [waitingWords, sideWords, spacePagesWords, uxDoc],
        person,
      )
      owner = person
    }
    return client
  }
  bindHighlights(doc)
  doc.addEventListener('formdata', (e) => {
    let form = e.target as HTMLFormElement
    if (!form.matches('[data-operator-start]')) return
    handoffScreen(doc, e.formData)
  })
  bindSidebar(doc, graph)
  bindSide(doc, graph, (person) => sidebar(graph(person), person))
  let page = () => {
    for (
      let root of doc.querySelectorAll<HTMLElement>('[data-inbox-actions]')
    ) {
      bindActions(
        root,
        pageGraph(actionWords, root.dataset.inboxScope!),
        leaving(doc),
      )
    }
  }
  page()
  doc.addEventListener(PAGE, page)
}

if (inPage()) start(document)
