import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { mint } from '@yaks/graph'
import type { Frame } from '@yaks/sync'
import { equal, test } from '@yaks/testing'
import { FakeTime } from '@std/testing/time'
import {
  activity,
  activityRow,
  binding,
  RUNNING_AGE,
} from './connected-activity.ts'
import { ConnectedAgents } from './connected-activity-view.ts'
import { mountConnected } from './connected-activity-browser.ts'

test('a sliding aside releases its activity feed when it leaves the page', () => {
  let { document, Event, window } = parseHTML(
    `<html><body><aside>${
      renderToStaticMarkup(h(ConnectedAgents))
    }</aside></body></html>`,
  )
  let aside = document.querySelector('aside')!
  let root = aside.querySelector<HTMLElement>('[data-connected-agents]')!
  let panel = root.closest<HTMLDetailsElement>('details')!
  let visible = true
  Object.assign(panel, {
    open: true,
    // Hidden contents can still have a layout box after a fold.
    getClientRects: () => [{}],
    checkVisibility: () => visible,
  })
  let calls: string[] = []
  let stop = mountConnected(root, mint(), {
    feed: {
      now: Date.now,
      subscribe: () => {
        calls.push('start')
        return () => calls.push('stop')
      },
    },
  })
  try {
    // The fragment changes while the aside still occupies space. Reversing
    // that close leaves the same stream in place.
    let change = () => window.dispatchEvent(new Event('hashchange'))
    change()
    change()
    aside.dispatchEvent(new Event('transitioncancel'))
    equal(calls, ['start'])
    change()
    visible = false
    aside.dispatchEvent(new Event('transitionend'))
    equal(calls, ['start', 'stop'])
    // With reduced motion the new layout is available at the change itself.
    visible = true
    change()
    visible = false
    change()
    equal(calls, ['start', 'stop', 'start', 'stop'])
  } finally {
    stop()
  }
})

test('a completion updates its open fold and a viewer lives only while open', () => {
  using time = new FakeTime()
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
    'yak',
    binding(person, connection, null, mint()),
    {
      name: 'graph_query',
      title: 'Query entities',
      step: { doing: 'Looking…', done: 'Looked', icon: 'search' },
    },
  )
  let app = { id: mint(), name: 'recipes' }
  let before = activity(
    mint(),
    now - RUNNING_AGE,
    'ChatGPT',
    binding(person, mint(), null),
    { name: 'graph_apply', title: 'Updated the data' },
    {},
    true,
  )
  let stop = mountConnected(root, person, {
    viewer: (_, ref) => {
      calls.push(ref)
      return () => calls.push('closed')
    },
    feed: {
      now: Date.now,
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
      bundles: [
        activityRow({ ...before, ended: before.at, outcome: 'Finished' }),
        activityRow({ ...call, machine: 'office', viewer: { ref: 'opaque' } }),
      ],
    })
    let fold = root.querySelector<HTMLDetailsElement>('details')!
    let line = fold.querySelector('li')
    equal(
      fold.querySelector('[data-connected-name]')?.textContent,
      'yak CLI · office',
    )
    equal(fold.querySelector('[data-connected-age]')?.textContent, 'Now')
    let older = root.querySelectorAll('[data-connected-name]')[1].closest(
      'details',
    )!
    equal(older.querySelector('[data-connected-name]')?.textContent, 'ChatGPT')
    equal(older.hasAttribute('data-idle'), true)
    equal(older.textContent?.includes('Finished'), false)
    equal(
      older.querySelector('[data-connected-status]')?.hasAttribute('hidden'),
      true,
    )
    equal(root.textContent?.includes('Conversation unavailable'), false)
    equal(
      line?.querySelector('time')?.textContent?.match(/^\d\d:\d\d$/)?.length,
      1,
    )
    equal(!!line?.querySelector('.Glyph-search'), true)
    equal(line?.textContent?.includes('Running'), true)
    equal(calls, [])
    toggle(fold, true)
    equal(calls, ['opaque'])
    pushed({
      id: 'feed',
      bundles: [
        activityRow({
          ...call,
          app,
          viewer: { ref: 'opaque' },
          outcome: '3 rows returned',
          ended: now,
        }),
      ],
    })
    equal(fold.querySelector('li'), line)
    equal(line?.querySelector('[data-connected-result]')?.textContent, '3 rows')
    equal(line?.querySelector('a')?.textContent, 'recipes')
    equal(
      line?.querySelector('a')?.getAttribute('href')?.endsWith(
        `?call=${call.id}`,
      ),
      true,
    )
    time.tick(2_000)
    equal(fold.querySelector('[data-connected-age]')?.textContent, '2s ago')
    let failed = {
      ...before,
      id: mint(),
      at: now + 2_000,
      ended: now + 2_000,
      failure: 'refused' as const,
      outcome: 'Access refused',
    }
    pushed({ id: 'feed', bundles: [activityRow(failed)] })
    equal(root.querySelector('details'), older)
    let refusal = older.querySelector<HTMLDetailsElement>('li details')!
    equal(refusal.open || false, false)
    equal(
      refusal.querySelector('[data-connected-result]')?.textContent,
      'Refused',
    )
    toggle(refusal, true)
    equal(
      refusal.querySelector('[data-connected-tool]')?.textContent,
      'graph_apply',
    )
    equal(
      refusal.querySelector('[data-connected-details]')?.textContent?.endsWith(
        'Access refused',
      ),
      true,
    )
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
