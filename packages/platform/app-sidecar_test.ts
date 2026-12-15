import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { appSidecarLook } from './app-sidecar-view.ts'

test("an app's side-car holds the edit tab, friends, the gift, the Operator's chat, and their panes, shut", async () => {
  let { html, css } = await appSidecarLook()
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let tabs = [...document.querySelectorAll<HTMLElement>('.Sidecar_Item')]
  equal(tabs.map((t) => t.dataset.item), ['edit', 'friends', 'invite', 'chat'])
  equal(tabs.map((t) => t.dataset.tip), [
    "Edit this page's words",
    'Friends',
    'Invite a friend',
    'Chat with the Operator',
  ])
  equal(tabs[0].getAttribute('aria-pressed'), 'false')
  for (
    let [name, panes] of [
      ['friends', 'friends invite'],
      ['invite', 'friends invite'],
      ['chat', 'chat'],
    ]
  ) {
    let tab = tabs.find((t) => t.dataset.item == name)!
    let pane = document.getElementById(tab.getAttribute('aria-controls')!)!
    equal([pane.hidden, pane.dataset.pane], [true, panes])
  }
  equal(!!document.querySelector('.Sidecar_Bar > .Sidecar_Yak'), true)
  // Its look is its shadow root's alone: no sheet of it reaches the page.
  equal([css.includes(':root'), css.includes('.Sidecar_Pill')], [false, true])
  // The mounted editor can serve every texture on the app's own origin.
  equal(css.includes('file://'), false)
  equal(css.includes('url("_ui/'), true)
})

test('each side-car wears just the chosen skin and serves its files beside the app', async () => {
  let { css } = await appSidecarLook('pencil')
  equal(css.includes('file://'), false)
  equal(css.includes('pencil.svg#line'), true)
  equal((await appSidecarLook()).css.includes('pencil.svg'), false)
})
