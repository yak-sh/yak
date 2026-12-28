import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { feedbackSidecar } from '@yaks/feedback/sidecar'
import { sidecar } from '@yaks/ux/sidecar'
import { renderToStaticMarkup } from 'react-dom/server'
import { sidecarView } from '@yaks/friends/sidecar-view'
import { editCorner } from './app-sidecar.ts'
import { appSidecarLook } from './app-sidecar-view.ts'

test("an app's side-car holds the edit tab, friends, the gift, the Operator's chat and their panes, shut", async () => {
  let { html, css } = await appSidecarLook()
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let tabs = [...document.querySelectorAll<HTMLElement>('.Sidecar_Item')]
  equal(tabs.map((t) => t.dataset.item), [
    'dashboard',
    'edit',
    'friends',
    'invite',
    'chat',
  ])
  equal(tabs.map((t) => t.dataset.tip), [
    'Dashboard',
    "Edit this page's words",
    'Friends',
    'Invite a friend',
    'Chat with the Operator',
  ])
  for (
    let [name, panes] of [
      ['edit', 'edit'],
      ['friends', 'friends invite'],
      ['invite', 'friends invite'],
      ['chat', 'chat'],
    ]
  ) {
    let tab = tabs.find((t) => t.dataset.item == name)!
    equal(tab.getAttribute('aria-selected'), 'false')
    let pane = document.getElementById(tab.getAttribute('aria-controls')!)!
    equal([pane.hidden, pane.dataset.pane], [true, panes])
  }
  // The Dashboard tab waits hidden for a window that came from there.
  equal(tabs.map((t) => t.hidden), [true, false, false, false, false])
  equal(!!document.querySelector('.Sidecar_Bar > .Sidecar_Yak'), true)
  // Its look is its shadow root's alone: no sheet of it reaches the page.
  equal([css.includes(':root'), css.includes('.Sidecar_Pill')], [false, true])
  // The mounted editor can serve every texture on the app's own origin.
  equal(css.includes('file://'), false)
  equal(css.includes('url("_ui/'), true)
})

test('only an open Edit pane edits the page, including when its code arrives late', async () => {
  let { html } = await appSidecarLook()
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let car = document.querySelector<HTMLElement>('.Sidecar')!
  let side = sidecar(car)
  let events: string[] = []
  let tab = (name: string) =>
    car.querySelector<HTMLElement>(`[data-item="${name}"]`)!
  let done = document.createElement('button')
  editCorner(side, '/cookbook/', () =>
    Promise.resolve((panel, close) => {
      events.push('start')
      done.onclick = close
      panel.replaceChildren(done)
      return {
        picked: () => null,
        stop: () => Promise.resolve(events.push('stop')),
      }
    }))
  let edit = tab('edit')
  let pane = document.getElementById(edit.getAttribute('aria-controls')!)!
  let settled = () => new Promise((go) => setTimeout(go, 0))
  edit.click()
  tab('friends').click()
  await settled()
  equal(events, [])
  edit.click()
  await settled()
  equal([edit.getAttribute('aria-selected'), pane.hidden], ['true', false])
  tab('chat').click()
  equal(events, ['start', 'stop'])
  edit.click()
  await settled()
  done.click()
  equal([side.state().open, pane.hidden], [undefined, true])
  equal(events, ['start', 'stop', 'start', 'stop'])
  side.stop()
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
    ['dashboard', 'feedback'],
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

test('Close dismisses Feedback while its composer loads, without starting capture', async () => {
  let { document } = parseHTML(`<html><body>${signed}</body></html>`)
  let side = sidecar(document.querySelector<HTMLElement>('.Sidecar')!)
  let bound = false
  let stop = feedbackSidecar(side, () =>
    Promise.resolve({
      bindFeedback: () => {
        bound = true
        return { open() {}, close() {} }
      },
    }), () => ({}))
  side.move({ type: 'open', name: 'feedback' })
  side.root.querySelector<HTMLElement>(
    '[data-pane=feedback] [data-panel-close]',
  )!.click()
  await Promise.resolve()
  equal([side.state().open, bound], [undefined, false])
  stop()
  side.stop()
})
