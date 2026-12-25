import { WriteRefused } from '@yaks/client'
import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { bindInvitePane, type Sharer } from './invite-binding.ts'
import { INVITE_PANE, INVITE_TAB } from '@yaks/dashboard/site-nav'
import { sidecarView } from '@yaks/friends/sidecar-view'
import { SIDECAR } from '@yaks/platform/names'
import { sidecar } from '@yaks/ux/sidecar'
import {
  type Invitation,
  INVITE_PAGE,
  inviteRow,
} from '@yaks/dashboard/account-rows'
import { openInvite } from '@yaks/dashboard/open-invite'
import { graph } from '../dashboard/page-graph_fixture_test.ts'
import { qr } from '@yaks/dashboard/qr'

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
  through: '2027-01-18T02:46:18.729Z',
})

let pane = (
  sharer: Sharer = {},
  answer: Parameters<typeof graph>[0] = (b) => Promise.resolve(b),
) => {
  let html = renderToStaticMarkup(
    sidecarView({ person: ADA, apex: 'yaks.app' }),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  let root = document.getElementById(INVITE_PANE)!
  let g = graph(answer)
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
  let form = root.querySelector<HTMLFormElement>('[data-friend-ask]')!
  let field = form.querySelector('input')!
  let draft = form.querySelector('a')!
  let ask = async (to: string) => {
    field.value = to
    form.dispatchEvent(
      new document.defaultView!.Event('submit', {
        bubbles: true,
        cancelable: true,
      }),
    )
    await Promise.resolve()
  }
  return {
    root,
    set,
    toggle,
    code,
    copy,
    share,
    made: () => made,
    g,
    ask,
    field,
    form,
    draft,
  }
}

test('the gift tab reads one invite on first open, with its link and QR', () => {
  let p = pane()
  equal(p.made(), 0)
  equal(p.code(), null)
  p.toggle()
  equal(p.made(), 1)
  equal(p.root.querySelector('h2')?.textContent, 'Invite a friend')
  equal(p.root.querySelectorAll('.Copy').length, 1)
  equal(p.root.querySelector('.Card, [type=radio]'), null)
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
  equal(shared, [{ text: 'Come build apps with me on yaks.app.', url: next }])
  for (
    let sharer of [{}, {
      share: () => Promise.resolve(),
      canShare: () => false,
    }]
  ) {
    let withoutShare = pane(sharer)
    withoutShare.toggle()
    equal(withoutShare.share(), null)
    equal(withoutShare.copy(), LINK)
  }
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

test('a cancelled share is quiet, a refused share points to Copy', async () => {
  for (let name of ['AbortError', 'NotAllowedError']) {
    let p = pane({
      share: () => Promise.reject(new DOMException('Stopped', name)),
    })
    p.toggle()
    p.share().click()
    await Promise.resolve()
    let error = p.root.querySelector('[data-invite-view] [role=alert]')
    equal(error?.textContent?.includes('Copy'), name == 'NotAllowedError')
  }
})

test('a member gets a friend request from the Invite composer', async () => {
  let p = pane()
  let focused: FocusOptions[] = []
  p.field.focus = (options) => focused.push(options!)
  p.toggle()
  equal(focused, [{ preventScroll: true }])
  await p.ask(' bo@example.com ')
  equal(p.g.wrote.flat().map((b) => b.friendAsk), [{
    email: 'bo@example.com',
  }])
  equal(
    p.form.querySelector('[role=status]')?.textContent,
    'Sent a friend request to bo@example.com.',
  )
  equal(p.field.value, '')
})

test('a refused request keeps the contact and the reason through link changes', async () => {
  let message = 'Choose someone other than yourself.'
  let p = pane(
    {},
    () => Promise.reject(new WriteRefused([], { error: 'arguments', message })),
  )
  p.toggle()
  await p.ask('ada@example.com')
  p.set('https://yaks.app/i/fresh')
  equal(p.root.querySelector('input')?.value, 'ada@example.com')
  equal(p.form.querySelector('[role=alert]')?.textContent, message)
  equal(p.draft.hidden, true)
})

test('new friends get the personal link in an addressed email or text draft', async () => {
  let p = pane(
    {},
    () =>
      Promise.reject(
        new WriteRefused([], { error: 'missing', message: 'No account.' }),
      ),
  )
  p.toggle()
  let sent = 0
  p.draft.addEventListener('click', () => sent++)
  await p.ask('new+team@example.com')
  equal(p.draft.hidden, false)
  equal(sent, 0)
  let email = new URL(p.draft.getAttribute('href')!)
  equal(decodeURIComponent(email.pathname), 'new+team@example.com')
  equal(email.searchParams.get('body')?.includes(LINK), true)
  let next = 'https://yaks.app/i/fresh'
  p.set(next)
  await p.ask('+1 (269) 555-0142')
  equal(sent, 1)
  let sms = new URL(p.draft.getAttribute('href')!)
  equal(sms.protocol + sms.pathname, 'sms:+12695550142')
  equal(sms.searchParams.get('body')?.includes(next), true)
  await p.ask('bad@')
  equal(p.draft.hidden, true)
  equal(p.g.wrote.length, 1)
  equal(
    p.form.querySelector('[role=alert]')?.textContent,
    'Enter an email or phone number.',
  )
})
