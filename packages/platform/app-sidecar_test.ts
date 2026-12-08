import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { appSidecarLook } from './app-sidecar-view.ts'

test("an app's side-car holds the edit tab, the Operator's chat nearest the yak, and the chat's pane, shut", async () => {
  let { html, css } = await appSidecarLook()
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let tabs = [...document.querySelectorAll<HTMLElement>('.Sidecar_Item')]
  equal(tabs.map((t) => t.dataset.item), ['edit', 'chat'])
  equal(tabs[0].getAttribute('aria-pressed'), 'false')
  equal(tabs[1].getAttribute('aria-controls'), 'sidecar-chat')
  let pane = document.getElementById('sidecar-chat')!
  equal([pane.hidden, pane.dataset.pane], [true, 'chat'])
  equal(!!document.querySelector('.Sidecar_Bar > .Sidecar_Yak'), true)
  // Its look is its shadow root's alone: no sheet of it reaches the page.
  equal([css.includes(':root'), css.includes('.Sidecar_Pill')], [false, true])
})
