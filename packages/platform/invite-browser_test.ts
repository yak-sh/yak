import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { bindInvitePane, type Sharer } from './invite-binding.ts'
import { INVITE_PANE, INVITE_TAB } from './invite-view.ts'
import { SIDECAR, sidecarView } from './sidecar-view.ts'
import { sidecar } from '@yaks/ux/sidecar'
import { type Invitation, INVITE_PAGE, inviteRow } from './account-rows.ts'
import { openInvite } from './open-invite.ts'
import { graph } from './page-graph_fixture_test.ts'
import { qr } from './qr.ts'

let ADA = 'person-ada'
let LINK = 'https://yaks.app/i/k7q2m'
let invitation = (link = LINK): Invitation => ({
  said: 'Hi yaks.app, sign me up! (invite from Ada, k7q2m)',
  link,
  share: 'https://yaks.app/?ref=public-code',
  text: 'sms:+18885550100?body=sign%20me%20up',
  mail: 'mailto:signup@yaks.app?body=sign%20me%20up',
  address: 'signup@yaks.app',
  joined: 2,
  built: 1,
})

let pane = (sharer?: Sharer) => {
  let html = renderToStaticMarkup(
    sidecarView({ person: ADA, apex: 'yaks.app' }),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let root = document.getElementById(INVITE_PANE)!
  let g = graph((b) => Promise.resolve(b))
  let set = (link?: string) =>
    g.set(INVITE_PAGE, [inviteRow(ADA, invitation(link))])
  set()
  let made = 0
  bindInvitePane(root, () => (made++, g), sharer)
  let car = sidecar(document.getElementById(SIDECAR)!)
  let toggle = () => car.move({ type: 'tab', name: INVITE_TAB })
  let code = () => root.querySelector('.Invite_Code')
  let copy = () => root.querySelector('.Copy_Text')?.textContent
  let share = () => root.querySelector<HTMLElement>('[data-share]')!
  return { root, set, toggle, code, copy, share, made: () => made }
}

test('the gift tab reads one invite on first open, with its link and QR', () => {
  let p = pane()
  equal(p.made(), 0)
  equal(p.code(), null)
  p.toggle()
  equal(p.made(), 1)
  equal(p.root.querySelector('h2')?.textContent, 'A free month for each friend')
  equal(p.root.querySelectorAll('.Copy').length, 1)
  equal(p.root.querySelector('form, .Card, [type=radio]'), null)
  equal(p.copy(), LINK)
  equal(p.code()?.getAttribute('href'), LINK)
  equal(
    p.code()?.querySelector('svg path')?.getAttribute('d'),
    parseHTML(qr(LINK, '')).document.querySelector('path')?.getAttribute('d'),
  )
  equal(
    p.root.querySelector('figcaption')?.textContent,
    'Have a friend scan this.',
  )
  p.toggle()
  p.toggle()
  equal(p.made(), 1)
})

test('copy, the QR and Share follow the invite link when it changes', async () => {
  let shared: ShareData[] = []
  let p = pane({ share: (d) => (shared.push(d!), Promise.resolve()) })
  p.toggle()
  equal(p.root.querySelector<HTMLElement>('.Copy_Go')?.hidden, false)
  equal(p.share().hidden, false)
  let next = 'https://yaks.app/i/tbn8j'
  p.set(next)
  equal(p.copy(), next)
  equal(p.code()?.getAttribute('href'), next)
  equal(p.share().hidden, false)
  p.share().click()
  await Promise.resolve()
  equal(shared.map((d) => d.url), [next])
  let withoutShare = pane()
  withoutShare.toggle()
  equal(withoutShare.share().hidden, true)
})

test('opening Invite a friend shows the pane even on a second selection', () => {
  let p = pane()
  let doc = p.root.ownerDocument
  equal(openInvite(doc), true)
  equal(p.root.hidden, false)
  equal(p.copy(), LINK)
  equal(openInvite(doc), true)
  equal(p.root.hidden, false)
  equal(p.made(), 1)
  equal(openInvite(parseHTML('<html></html>').document), false)
})
