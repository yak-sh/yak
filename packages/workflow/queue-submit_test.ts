import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { type Bundle, mint } from '@yaks/graph'
import { equal, lend, match, test } from '@yaks/testing'
import { heldDrafts } from '@yaks/ux'
import { LookupSubmit } from './queue-submit.ts'

let source = {
  entity: { eid: mint() },
  doc: { title: 'Church archive' },
  work_source: { agents: false },
}

test('dropping a file submits found evidence against the looked-up task', async () => {
  let { document, Event } = parseHTML('<main></main>')
  let back = lend('document', document)
  let root = document.querySelector('main')!
  let outcome = Promise.withResolvers<Bundle[]>()
  let attachment = mint()
  let task = mint()
  let file = new File(['record'], 'register.pdf', { type: 'application/pdf' })
  try {
    render(
      h(LookupSubmit, {
        row: {
          entity: { eid: task },
          task: {},
          work_lookup: { source: source.entity.eid, query: 'Find Ada' },
        },
        source,
        actor: mint(),
        now: () => 0,
        at: 'lookups',
        drafts: heldDrafts(),
        upload: (dropped) => {
          equal(dropped, file)
          return Promise.resolve({ attachment })
        },
        apply: (rows) => {
          outcome.resolve(rows)
          return Promise.resolve()
        },
      }),
      root,
    )
    let drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [file] } })
    root.querySelector('.Drop_Zone')!.dispatchEvent(drop)
    let [, tried, record] = await outcome.promise
    match(tried, { work_attempt: { task, outcome: 'found' } })
    match(record, { work_evidence: { task, attachment } })
  } finally {
    render(null, root)
    back()
  }
})
