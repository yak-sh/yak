// yaks.app's card actions (@yaks/dashboard/updates-browser) in the tab's page
// graph (@yaks/dashboard/page-graph), with the sidebar drawn from the same graph
// (@yaks/dashboard/side-browser).
import { bindHighlights } from '@yaks/ux/highlight'
import { handoffScreen } from './screen-browser.ts'
import { bindSidebar, sidebar } from '@yaks/ux/sidebar-browser'
import { uxDoc } from '@yaks/ux/vocab'
import { inPage } from '@yaks/ui/in-page'
import { actionWords } from '@yaks/inbox/actions-browser'
import { bindCardActions } from '@yaks/dashboard/updates-browser'
import { pageGraph } from '@yaks/dashboard/page-graph'
import { waitingWords } from '@yaks/dashboard/update-waiting'
import { sideWords } from '@yaks/dashboard/side-rows'
import { spacePagesWords } from '@yaks/dashboard/space-pages'
import { bindSide } from '@yaks/dashboard/side-browser'
import { askEntity } from './ask-entity-browser.ts'

const BOUND = Symbol.for('@yaks/operator/updates-browser')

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
  bindSide(
    doc,
    graph,
    (person) => sidebar(graph(person), person),
    askEntity,
  )
  bindCardActions(doc, (person) => pageGraph(actionWords, person))
}

if (inPage()) start(document)
