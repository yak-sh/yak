import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { WriteRefused } from '@yaks/client'
import {
  binnedRows,
  spaceSettings,
  spaceTrash,
} from '@yaks/dashboard/space-pages'
import { graph } from '../dashboard/page-graph_fixture_test.ts'
import { bindTrash } from './trash-browser.ts'
import { held, page, SPACE } from './trash_fixture_test.ts'

// Ada's Trash holding Notes, bound to a page graph that answers each write
// with `answer`.
let bound = (answer: (b: Bundle[]) => Promise<Bundle[]>) => {
  let rows = held([{ item: 'a1', kind: 'app', name: 'Notes' }])
  let root = page(rows)
  let g = graph(answer)
  g.set(spaceSettings(SPACE), rows.settings)
  g.set(spaceTrash(SPACE), rows.page!)
  bindTrash(root, g)
  let restore = () => root.querySelector<HTMLElement>('[data-restore]')!.click()
  return { root, g, restore }
}
let tick = () => new Promise((go) => setTimeout(go))
let shown = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll(selector)].filter((n) => !n.hasAttribute('hidden'))
    .map((n) => n.textContent)

test('Restore takes the row off at once, and says where the app is back', async () => {
  let { root, g, restore } = bound((b) =>
    Promise.resolve(b.map((x) => ({
      ...x,
      restoreBinned: {
        ...x.restoreBinned as object,
        said: 'Restored at /notes/.',
      },
    })))
  )
  restore()
  equal(root.querySelector('[data-restore]'), null)
  await tick()
  equal(g.wrote.map(([b]) => b.restoreBinned), [{ space: SPACE, item: 'a1' }])
  g.set(spaceTrash(SPACE), binnedRows(SPACE, []))
  equal(shown(root, '[data-said]'), ['Restored at /notes/.'])
})

test('a refused restore puts the row back and says why', async () => {
  let message = 'The requested item is no longer in the trash.'
  let { root, restore } = bound((b) =>
    Promise.reject(
      new WriteRefused(b, { error: 'arguments', message } as never),
    )
  )
  restore()
  await tick()
  equal(root.querySelectorAll('[data-restore]').length, 1)
  equal(shown(root, '[data-error-text]'), [message])
})
