import { equal, ok, test } from '@yaks/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import { bindInvite, type Sharer } from './invite-browser.ts'
import { bindInvitePane } from './invite-binding.ts'
import { INVITE_PANE } from './invite-view.ts'
import { SIDECAR, sidecarView } from './sidecar-view.ts'
import { sidecar } from '@yaks/ux/sidecar'
import { WriteRefused } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { type InviteView, inviteView } from './invite-view.ts'
import { type Invitation, INVITE_PAGE, inviteRow } from './account-rows.ts'
import { type Picked, SIDE_SPACES, spaceRows } from './side-rows.ts'
import { graph } from './page-graph_fixture_test.ts'

let ADA = 'person-ada'
let view: InviteView = { person: ADA, apex: 'yaks.app' }
let said = 'Hi yaks.app, sign me up! (invite from Ada, k7q2m)'
let LINK = 'https://yaks.app/i/k7q2m'
let invite = (joined = 0, built = 0): Invitation => ({
  said,
  link: LINK,
  text: `sms:+18885550100?&body=${encodeURIComponent(said)}`,
  mail: `mailto:signup@yaks.app?body=${encodeURIComponent(said)}`,
  address: 'signup@yaks.app',
  joined,
  built,
})
let spaces = (title: string): (Picked & { eid: string })[] => [
  { eid: 'space-ada', slug: 'ada', title, owner: true, own: true },
]

// The Invite view as the server draws it, kept drawn from a graph holding
// the rows it was drawn from, in a browser that shares with `sharer`.
let bound = (sharer?: Sharer) => {
  let html = renderToString(
    h(
      'div',
      { 'data-view': 'invite', 'data-invite-view': JSON.stringify(view) },
      inviteView(view, invite(), spaces('Ada’s')),
    ),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let root = document.querySelector<HTMLElement>('[data-view]')!
  let g = graph((b) => Promise.resolve(b))
  g.set(INVITE_PAGE, [inviteRow(ADA, invite())])
  g.set(SIDE_SPACES, spaceRows(ADA, spaces('Ada’s')))
  bindInvite(root, g, sharer)
  let month = () =>
    [...root.querySelectorAll('p')].map((p) => p.textContent ?? '')
      .find((t) => t.startsWith('Each friend')) ?? ''
  return { root, g, month }
}

test('each way is a code to scan that opens the words, and what sending agrees to', () => {
  let { root } = bound()
  let codes = [...root.querySelectorAll('.Invite_Code')]
  equal(codes.map((a) => a.getAttribute('href')), [
    invite().text,
    invite().mail,
  ])
  ok(codes.every((a) => a.querySelector('svg[role=img] path')))
  equal(root.querySelector('.Invite_Words')?.textContent, said)
})

test('a friend who signs up and builds is counted at once, for the space renamed elsewhere', () => {
  let { g, month } = bound()
  ok(!month().includes('signed up'), month())
  g.set(INVITE_PAGE, [inviteRow(ADA, invite(2, 1))])
  g.set(SIDE_SPACES, spaceRows(ADA, spaces('Books')))
  ok(
    month().startsWith(
      'Each friend who signs up and builds their first app gives Books one more free month',
    ),
    month(),
  )
  ok(
    month().endsWith(
      '2 people have signed up with your invite so far, and 1 built an app.',
    ),
    month(),
  )
})

test('the link is there to copy, and to share where the browser can', async () => {
  let shared: ShareData[] = []
  let { root, g } = bound({
    share: (d) => (shared.push(d!), Promise.resolve()),
  })
  let go = () => root.querySelector<HTMLElement>('.Invite_Share')!
  equal(root.querySelector('.Invite_Link .Copy_Text')?.textContent, LINK)
  equal(root.querySelector<HTMLElement>('.Copy_Go')?.hidden, false)
  equal(go().hidden, false)
  g.set(INVITE_PAGE, [inviteRow(ADA, invite(1))])
  equal(go().hidden, false, 'still there once drawn again')
  go().click()
  await Promise.resolve()
  equal(shared.map((d) => d.url), [LINK])
  equal(bound().root.querySelector<HTMLElement>('.Invite_Share')?.hidden, true)
})

test('the way chosen stays chosen as the page is drawn again', () => {
  let { root, g } = bound()
  let email = () => root.querySelector<HTMLInputElement>('#way-email')!
  email().checked = true
  g.set(INVITE_PAGE, [inviteRow(ADA, invite(1))])
  equal(email().checked, true)
})

// The side-car's invite: a friend's email over the person's invite, read
// once the gift tab first opens it.
let pane = (answer = (b: Bundle[]) => Promise.resolve(b)) => {
  let html = renderToString(sidecarView(view))
  let { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  let root = document.getElementById(INVITE_PANE)!
  let g = graph(answer)
  g.set(INVITE_PAGE, [inviteRow(ADA, invite())])
  g.set(SIDE_SPACES, spaceRows(ADA, spaces('Ada’s')))
  let made = 0
  bindInvitePane(root, () => (made++, g))
  let car = sidecar(document.getElementById(SIDECAR)!)
  let ask = async (email: string) => {
    let form = root.querySelector<HTMLFormElement>('[data-invite-ask]')!
    form.querySelector('input')!.value = email
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    )
    await new Promise((r) => setTimeout(r))
    return root.querySelector('[data-said]')?.textContent ||
      root.querySelector('.ErrorNotice')?.textContent
  }
  return { root, g, car, ask, made: () => made }
}

test('the gift tab opens the invite, which is read only once it is opened', () => {
  let { root, car, made } = pane()
  equal(made(), 0)
  equal(root.querySelector('.Invite_Code'), null)
  car.move({ type: 'tab', name: 'invite' })
  equal(made(), 1)
  equal(root.querySelectorAll('.Invite_Code').length, 2)
  equal(root.querySelector('.Invite_Link .Copy_Text')?.textContent, LINK)
  ok(!root.querySelector('#way-text'), 'its ways are its own, not the page’s')
})

test('a friend’s email in the invite asks them, and a refusal says why', async () => {
  let { g, ask } = pane()
  equal(
    await ask('bo@example.com'),
    'Asked bo@example.com. They are in your friends, waiting to say yes.',
  )
  equal(g.wrote.flat().map((b) => b.friendAsk), [{ email: 'bo@example.com' }])
  let no = 'Nobody on yaks.app signs in with that email yet.'
  let refused = pane((b) =>
    Promise.reject(
      new WriteRefused(b, { error: 'missing', message: no } as never),
    )
  )
  equal(await refused.ask('new@example.com'), no)
})
