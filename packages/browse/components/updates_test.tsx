/** @jsxImportSource react */
// The owner's cards are archived and snoozed where a package offers `aside`
// (@yaks/notify), and what is put away leaves the sidebar's count.
import { equal, test } from '@yaks/testing'
import { until } from '../testing.ts'
import { createElement as h } from 'react'
import { act } from '@yaks/react/testing'
import { home } from '@yaks/project/views'
import { aside } from '@yaks/notify/views'
import type { Bundle } from '@yaks/graph'
import { cache, config, owner } from '../live.ts'
import { host } from '../host_testing.ts'
import { bindHistory } from '../history.ts'
import { mount } from './mount.ts'
import { Updates } from './Updates.tsx'
import { AppSidebar } from './places.tsx'
import { offerPlaces } from './offers.ts'
import '../domain-host.tsx'

let OWNER = 'aaaaaaaa-0000-4000-8000-00000000000a'
let TASK = 'aaaaaaaa-0000-4000-8000-00000000000c'

test('a card is archived, and comes off the page', async () => {
  let prior = config.host
  config.host = 'browser.test'
  let task = {
    entity: { eid: TASK, num: 3 },
    task: { status: 'open' },
    filed: { assignee: OWNER },
    doc: { eid: TASK, title: 'Sign the lease', body: 'It is on the desk.' },
    created: { at: '2026-01-01T00:00:00.000Z' },
  }
  let wire = host((a) => ({
    bundles: a.subscribe.startsWith('.task.status') ? [task] : [],
  }))
  cache.value = { [TASK]: task } as unknown as typeof cache.value
  owner.value = OWNER
  offerPlaces({ home, aside })
  bindHistory(undefined)
  let { root, free } = mount(
    h('div', {}, h(AppSidebar, {}), h(Updates, { home, actor: OWNER })),
  )
  let cards = () => root.querySelectorAll('[data-inbox-card]').length
  try {
    await until(() => cards() == 1)
    let button = [...root.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Archive')
    )!
    let form = root.querySelector('form[data-inbox-action=dismiss]')!
    equal(!!button, true)
    await act(() => {
      let ev = new root.ownerDocument.defaultView!.Event('submit', {
        bubbles: true,
        cancelable: true,
      })
      form.dispatchEvent(Object.assign(ev, { submitter: button }))
    })
    // The server answers the person's archived rows with the one just written.
    let mine = () => Object.values(cache.peek()).find((b) => b.subscription)!
    await until(() => !!mine())
    let asked = wire.asked().find((a) => a.subscribe.includes('&.archived'))!
    await act(() =>
      wire.say({ id: asked.id, bundles: [mine() as unknown as Bundle] })
    )
    await until(() => cards() == 0)
    equal((mine().subscription as { target: string }).target, TASK)
    // The sidebar's count asks without it.
    await until(() =>
      wire.asked().some((a) =>
        a.subscribe.includes(`.entity.eid!=${TASK}&.count`)
      )
    )
  } finally {
    free()
    wire.free()
    offerPlaces({})
    owner.value = undefined
    cache.value = {}
    config.host = prior
  }
})
