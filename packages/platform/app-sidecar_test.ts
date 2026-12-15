import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { feedbackSidecar } from '@yaks/feedback/sidecar'
import { sidecar } from '@yaks/ux/sidecar'
import { renderToStaticMarkup } from 'react-dom/server'
import { sidecarView } from './sidecar-view.ts'
import { appSidecarLook } from './app-sidecar-view.ts'

test("an app's side-car holds the edit tab, friends, the gift, the Operator's chat, feedback and their panes, shut", async () => {
  let { html, css } = await appSidecarLook()
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let tabs = [...document.querySelectorAll<HTMLElement>('.Sidecar_Item')]
  equal(tabs.map((t) => t.dataset.item), [
    'edit',
    'friends',
    'invite',
    'chat',
    'feedback',
  ])
  equal(tabs.map((t) => t.dataset.tip), [
    "Edit this page's words",
    'Friends',
    'Invite a friend',
    'Chat with the Operator',
    'Send feedback',
  ])
  equal(tabs[0].getAttribute('aria-pressed'), 'false')
  for (
    let [name, panes] of [
      ['friends', 'friends invite'],
      ['invite', 'friends invite'],
      ['chat', 'chat'],
      ['feedback', 'feedback'],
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

let visitor = await appSidecarLook(undefined, true)
let signed = renderToStaticMarkup(
  sidecarView({ person: 'Ada', apex: 'yaks.app' }),
)

test('visitors can give feedback without access to editing or a member’s conversations', () => {
  let { document } = parseHTML(visitor.html)
  equal(
    [...document.querySelectorAll('[data-item]')].map((t) =>
      t.getAttribute('data-item')
    ),
    ['feedback'],
  )
  equal(
    document.querySelector('[data-pane=feedback]')?.hasAttribute(
      'data-private',
    ),
    true,
  )
})

test('the bug tab opens one support chat and releases it while another pane is open', async () => {
  let { document } = parseHTML(`<html><body>${signed}</body></html>`)
  let car = document.querySelector<HTMLElement>('.Sidecar')!
  let side = sidecar(car)
  let events: string[] = []
  let stop = feedbackSidecar(side, () =>
    Promise.resolve({
      bindFeedback: ({ pane }) => {
        events.push('bind')
        return {
          open: () => events.push(pane.hidden ? 'hidden' : 'open'),
          close: () => events.push('close'),
        }
      },
    }), () => ({}))
  let press = (name: string) =>
    car.querySelector<HTMLElement>(`[data-item="${name}"]`)!.click()
  press('friends')
  equal(events, [])
  press('feedback')
  await Promise.resolve()
  press('invite')
  press('feedback')
  stop()
  equal(events, ['bind', 'open', 'close', 'open', 'close'])
})
