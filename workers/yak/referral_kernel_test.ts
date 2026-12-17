// The invite address opens the gift pane on the person's dashboard.
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { dashboardPath, managePath } from '@yaks/platform/routes'
import { INVITE_PANE, INVITE_TAB } from '@yaks/platform/invite-view'
import { paneAddress } from '@yaks/platform/friends-pane'
import { INVITE_PAGE, inviteOf } from '@yaks/platform/account-rows'
import { kernel, signIn } from './probe.ts'
import { personRows } from './side.ts'

let k = await kernel()
let them = await signIn(k)
let open = (path: string) =>
  k.at('yaks.app', path, { headers: { cookie: them.cookie } })
let invite = managePath('invite')
let own = (await k.dir.own(them.person))!
let address = new URL(
  dashboardPath(own.slug) + paneAddress(INVITE_TAB),
  'https://yaks.app',
)
let answer = await open(invite)
let dashboard = parseHTML(await (await open(address.pathname)).text()).document

test('the invite address and the Dashboard action lead to its gift pane', () => {
  equal(answer.status, 302)
  equal(answer.headers.get('location'), address.href)
  let action = dashboard.querySelector(
    `.Dash_Invite a.Button[href="${invite}"]`,
  )
  equal(action?.textContent, 'Invite a friend')
  equal(action?.getAttribute('aria-controls'), INVITE_PANE)
  ok(dashboard.getElementById(INVITE_PANE))
})

test('the gift pane reads the same invite link on each visit', async () => {
  let read = async () =>
    inviteOf(await personRows(k.dir, them.person, INVITE_PAGE, k.env))?.link
  let link = await read()
  ok(link?.startsWith('https://yaks.app/i/'))
  equal(await read(), link)
})
