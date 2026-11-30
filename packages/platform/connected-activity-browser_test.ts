import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { mint } from '@yaks/graph'
import type { Frame } from '@yaks/sync'
import { equal, test } from '@yaks/testing'
import { activity, activityRow, binding } from './connected-activity.ts'
import { ConnectedAgents } from './connected-activity-view.ts'
import { mountConnected } from './connected-activity-browser.ts'

test('a completion updates its open fold and a viewer lives only while open', () => {
  let { document, Event } = parseHTML(
    `<html><body>${renderToStaticMarkup(h(ConnectedAgents))}</body></html>`,
  )
  let root = document.querySelector<HTMLElement>('[data-connected-agents]')!
  let panel = root.closest<HTMLDetailsElement>('details')!
  Object.assign(panel, { getClientRects: () => [{}] })
  let pushed: (frame: Frame) => void = () => {}
  let calls: string[] = []
  let person = mint()
  let connection = mint()
  let now = Date.now()
  let call = activity(
    mint(),
    now,
    'Agent A',
    binding(person, connection, null, mint()),
    {
      name: 'graph_query',
      title: 'Query entities',
    },
  )
  let stop = mountConnected(root, person, {
    viewer: (_, ref) => {
      calls.push(ref)
      return () => calls.push('closed')
    },
    feed: {
      now: () => now,
      subscribe: (receive) => {
        pushed = receive
        return () => {
          pushed = () => {}
        }
      },
    },
  })
  let toggle = (details: HTMLDetailsElement, open: boolean) => {
    details.open = open
    details.dispatchEvent(new Event('toggle'))
  }
  try {
    toggle(panel, true)
    pushed({
      id: 'feed',
      reset: true,
      bundles: [activityRow({ ...call, viewer: { ref: 'opaque' } })],
    })
    let fold = root.querySelector<HTMLDetailsElement>('details')!
    let line = fold.querySelector('li')
    equal(line?.textContent?.includes('Running'), true)
    equal(calls, [])
    toggle(fold, true)
    equal(calls, ['opaque'])
    pushed({
      id: 'feed',
      bundles: [
        activityRow({
          ...call,
          viewer: { ref: 'opaque' },
          outcome: '3 rows returned',
          ended: now,
        }),
      ],
    })
    equal(fold.querySelector('li'), line)
    equal(line?.textContent?.includes('3 rows returned'), true)
    // Another live update for this step does not reopen the same viewer.
    equal(calls, ['opaque'])
    toggle(fold, false)
    equal(calls, ['opaque', 'closed'])
    toggle(fold, true)
    toggle(panel, false)
    equal(calls, ['opaque', 'closed', 'opaque', 'closed'])
  } finally {
    stop()
  }
})
