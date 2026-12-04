import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { useValue } from '@yaks/react/testing'
import { Disclosure, disclosureAt, isOpen } from '@yaks/ux'
import { createElement as h } from 'react'
import { signal } from '@preact/signals-core'
import { mount } from './testing.ts'

test('a terminal disclosure follows the same supplied bundle, and shows only its summary while closed', async () => {
  let e = signal<Bundle>({ entity: { eid: disclosureAt('terminal') } })
  let App = () =>
    h(Disclosure, {
      e: useValue(e),
      onChange: (b) => e.value = b,
      summary: 'Completed',
    }, h('div', {}, 'Saved the village'))
  let ui = await mount(App, 30, 4)
  try {
    equal(ui.text().includes('▸ Completed'), true)
    equal(ui.text().includes('Saved the village'), false)
    await ui.send('\x1b[<0;3;1M\x1b[<0;3;1m')
    equal(isOpen(e.value), true)
    equal(ui.text().includes('▾ Completed'), true)
    equal(ui.text().includes('Saved the village'), true)
    await ui.send('\x1b[<0;3;1M\x1b[<0;3;1m')
    equal(isOpen(e.value), false)
    equal(ui.text().includes('Saved the village'), false)
  } finally {
    ui.free()
  }
})
