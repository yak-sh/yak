// The queue says it is empty only once its reads have answered.
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { act } from '@yaks/react/testing'
import { type Bundle, mint } from '@yaks/graph'
import { equal, lend, test } from '@yaks/testing'
import { heldDrafts } from '@yaks/ux'
import { WorkQueue } from './queue.ts'

test('a queue is loading, not empty, until its tasks answer', async () => {
  let { document } = parseHTML('<main></main>')
  let back = lend('document', document)
  let root = document.querySelector('main')!
  let task = mint()
  let ready = false, rows: Bundle[] = []
  let wakes = new Set<(rows: Bundle[]) => void>()
  let none: Bundle[] = []
  let app = {
    watch: (query: string) => ({
      get value() {
        return query.startsWith('.task') ? rows : none
      },
      get ready() {
        return ready
      },
      subscribe: (wake: (rows: Bundle[]) => void) => {
        wakes.add(wake)
        return () => void wakes.delete(wake)
      },
      close: () => {},
    }),
  }
  let answered = (found: Bundle[]) =>
    act(() => {
      ready = true
      rows = found
      for (let wake of [...wakes]) wake(rows)
    })
  let says = (words: string) => !!root.textContent?.includes(words)
  try {
    await act(() =>
      render(
        h(WorkQueue, {
          app,
          apply: () => Promise.resolve(),
          drafts: heldDrafts(),
          place: 'queue',
          taskId: task,
        }),
        root,
      )
    )
    equal([says('Loading tasks…'), says('No tasks yet.')], [true, false])
    await answered([])
    equal([says('Loading tasks…'), says('No tasks yet.')], [false, true])
    await answered([{
      entity: { eid: task },
      doc: { title: 'Find Ada' },
      task: {},
    }])
    equal([says('Find Ada'), says('No tasks yet.')], [true, false])
  } finally {
    render(null, root)
    back()
  }
})
