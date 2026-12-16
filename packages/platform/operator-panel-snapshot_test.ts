import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { pathOf, selected } from './operator-page-context.ts'
import { panelSnapshots } from './operator-panel-snapshot.ts'
import { pageContext, SNAPSHOT } from './operator-panel.ts'

test('the app supplies a fresh outline and picture for each turn, and only the frame names its socket', async () => {
  let origin = 'https://a.yaks.app'
  let detail = { page: origin + '/', title: 'A' }
  let summary: string
  let panel = panelSnapshots(origin, ({ id, screen }) => {
    equal(screen, true)
    panel.receive({
      id,
      detail: {
        ...detail,
        screen: { id: crypto.randomUUID(), summary: 'other' },
      },
      summary,
      image: jpeg,
    })
  })
  let last: Awaited<ReturnType<typeof panel.attach>>['captured']
  let sent: unknown[] = []
  for (summary of ['Watching', 'Watching', 'Activity']) {
    let form = new FormData()
    let request = crypto.randomUUID()
    last = (await panel.attach(form, request, detail, last)).captured
    let fields = JSON.parse(String(form.get('context')))
    let seen = pageContext({ ...fields, page: form.get('page') }, origin)
    sent.push([
      form.has('page_snapshot'),
      fields.sameAs ? { ...seen, sameAs: '' } : seen,
    ])
  }
  let screen = (summary: string) => ({ id: panel.screen!, summary })
  equal(sent, [
    [true, { ...detail, screen: screen('Watching'), screenshot: SNAPSHOT }],
    [false, {
      page: detail.page,
      title: '',
      sameAs: '',
      screen: screen('Watching'),
    }],
    [true, { ...detail, screen: screen('Activity'), screenshot: SNAPSHOT }],
  ])
})

let jpeg = new Blob(['picture'], { type: 'image/jpeg' })

test('older app pages and the extension still send a picture once', async () => {
  let origin = 'https://a.yaks.app'
  let page = { page: origin + '/', title: 'A' }
  for (let from of [origin, null]) {
    let panel = panelSnapshots(from, ({ id, screen }) => {
      equal(screen, from ? true : undefined)
      panel.receive({ id, detail: page, image: jpeg })
    })
    let form = new FormData()
    let request = crypto.randomUUID()
    let first = await panel.attach(form, request, page)
    equal((form.get('page_snapshot') as Blob).size, jpeg.size)
    let next = new FormData()
    await panel.attach(next, crypto.randomUUID(), page, first.captured)
    equal(next.has('page_snapshot'), false)
    equal(JSON.parse(String(next.get('context'))), { sameAs: request })
  }
})

let { document: doc } = parseHTML(
  '<html><body><button>Open <span data-private>secret</span> now</button></body></html>',
)
let button = doc.querySelector('button')!

test('a selection and a control label leave out private descendants', () => {
  let selectedNode: Node = button
  Object.defineProperty(doc, 'getSelection', {
    value: () => ({
      rangeCount: 1,
      getRangeAt: () => ({
        commonAncestorContainer: selectedNode,
        intersectsNode: () => true,
      }),
      toString: () => selectedNode.textContent,
    }),
  })
  equal(pathOf(button), 'Open now')
  equal(selected(doc), undefined)
  selectedNode = button.querySelector('span')!.firstChild!
  equal(selected(doc), undefined)
  selectedNode = button.firstChild!
  equal(selected(doc)?.text, 'Open')
})
