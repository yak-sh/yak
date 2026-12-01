import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { act, actNow } from '@yaks/react/testing'
import { type Bundle, mint } from '@yaks/graph'
import { equal, lend, match, test } from '@yaks/testing'
import { heldDrafts } from '@yaks/ux'
import { LookupSubmit } from './queue-submit.ts'
import { type Conversation, ConversationLine } from './queue-conversations.ts'

let source = {
  entity: { eid: mint() },
  doc: { title: 'Church archive' },
  work_source: { agents: false },
}

test('a lead offers retry for a failed handoff and a failed Operator turn', async () => {
  let { document, Event } = parseHTML('<main></main>')
  let back = lend('document', document)
  let root = document.querySelector('main')!
  let attempt = mint(), request = mint(), handoff = { eid: mint() }
  let row = {
    entity: { eid: mint() },
    task: {},
    work_review: { attempt },
  }
  let retries: string[] = []
  let patches: Bundle[][] = []
  let app = {
    watch: (query: string) => ({
      value: query.includes('.work_review_handoff.attempt')
        ? [{ entity: handoff, failed: {} }]
        : [{
          entity: { eid: attempt },
          doc: { body: 'Record.pdf' },
          work_attempt: { outcome: 'found' },
        }],
      subscribe: () => () => {},
      close: () => {},
    }),
  }
  let show = (standing?: Conversation) =>
    render(
      h(ConversationLine, {
        app,
        row,
        actor: mint(),
        standing,
        apply: (bundles) => Promise.resolve(patches.push(bundles)),
        api: {
          read: () => Promise.resolve({}),
          open: () => Promise.resolve('/conversation'),
          retry: (failed) => Promise.resolve(retries.push(failed.request)),
        },
      }),
      root,
    )
  let retry = () =>
    [...root.querySelectorAll('button')].find((button) =>
      button.textContent == 'Retry review'
    )!.dispatchEvent(new Event('click', { bubbles: true }))
  try {
    await act(() => show())
    equal(
      root.querySelector('[role=status]')?.textContent,
      'Record.pdf · Review failed to start. Retry review',
    )
    await act(() => void retry())
    await act(() =>
      show({
        request,
        state: 'failed',
        event: attempt,
        conversation: '/conversation',
      })
    )
    equal(
      root.querySelector('[role=status]')?.textContent,
      'Review failed. Retry review',
    )
    await act(() => void retry())
    equal(patches, [[{ entity: handoff, failed: null }]])
    equal(retries, [request])
  } finally {
    render(null, root)
    back()
  }
})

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

for (let method of ['drop', 'change']) {
  test(`${method} sends the supported files as one record`, async () => {
    let { document, Event } = parseHTML('<main></main>')
    let back = lend('document', document)
    let root = document.querySelector('main')!
    let jpeg = new File(['scan'], 'front.jpg', { type: 'image/jpeg' })
    let pdf = new File(['print'], 'back.pdf', { type: 'application/pdf' })
    let other = new File(['text'], 'notes.txt', { type: 'text/plain' })
    let front = mint(), backPage = mint()
    let uploaded = Promise.withResolvers<{ attachment: string }>()
    let sends: string[] = []
    let saved: Bundle[][] = []
    let retry = method == 'drop'
    try {
      render(
        h(LookupSubmit, {
          row: {
            entity: { eid: mint() },
            task: {},
            work_lookup: { source: source.entity.eid, query: 'Find Ada' },
          },
          source,
          actor: mint(),
          now: () => 0,
          at: 'lookups',
          drafts: heldDrafts(),
          upload: async (file, options) => {
            sends.push(file.name)
            if (file === jpeg) {
              options?.progress(2, [1])
              return await uploaded.promise
            }
            if (retry && sends.length === 2) throw new Error('Connection lost.')
            return { attachment: backPage }
          },
          apply: (rows) => {
            saved.push(rows)
            return Promise.resolve()
          },
        }),
        root,
      )
      let chooser = root.querySelector('input[type=file]') as HTMLInputElement
      equal(chooser.multiple || chooser.hasAttribute('multiple'), true)
      let files = [jpeg, other, pdf]
      let event = new Event(method, { bubbles: true, cancelable: true })
      actNow(() => {
        if (method == 'drop') {
          Object.defineProperty(event, 'dataTransfer', { value: { files } })
          root.querySelector('.Drop_Zone')!.dispatchEvent(event)
        } else {
          Object.defineProperty(chooser, 'files', { value: files })
          chooser.dispatchEvent(event)
        }
      })
      equal(root.querySelector('progress')?.getAttribute('value'), '2')
      equal(root.querySelectorAll('.Drop_Name').length, 2)
      equal(
        root.querySelector('.Drop_Said')?.textContent?.includes(other.name),
        true,
      )
      await act(async () => {
        uploaded.resolve({ attachment: front })
        await uploaded.promise
      })
      if (retry) {
        equal(saved.length, 0)
        equal(
          root.querySelector('.Drop_Chosen')?.textContent?.includes(
            'Connection lost.',
          ),
          true,
        )
        await act(async () => {
          root.querySelector('button[type=button]')!.dispatchEvent(
            new Event('click', { bubbles: true }),
          )
          await Promise.resolve()
        })
      }
      equal(
        sends,
        retry ? [jpeg.name, pdf.name, pdf.name] : [jpeg.name, pdf.name],
      )
      equal(saved.length, 1)
      let [row, tried, original, ...parts] = saved[0]
      match(row, {
        work_review: { attempt: '$attempt', evidence: '$evidence' },
      })
      match(tried, { work_attempt: { outcome: 'found' } })
      match(original, { doc: { title: 'front.jpg, back.pdf' } })
      equal(parts.map((part) => part.work_original), [
        { evidence: '$evidence', attachment: front, position: 0 },
        { evidence: '$evidence', attachment: backPage, position: 1 },
      ])
    } finally {
      render(null, root)
      back()
    }
  })
}
