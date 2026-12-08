import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { chatting, screen, type State } from './screen.ts'
import { NONE } from './consent.ts'

let YAKS = {
  name: 'yaks.app',
  origin: 'https://yaks.app',
  socket: 'wss://yaks.app/manage/{space}/operator?browser=1',
  panel: 'https://yaks.app/_operator-panel',
  description: 'Sees <pages>.',
}

// What a person sees and can press: the panel's words, and each button's
// action with the site it names.
let shown = (s: Partial<State>) => {
  let { document } = parseHTML(
    `<main>${screen(YAKS, { signed: true, consent: NONE, ...s })}</main>`,
  )
  let does = [...document.querySelectorAll('[data-do]')].map((b) =>
    [b.getAttribute('data-do'), b.getAttribute('data-site')]
      .filter(Boolean).join(' ')
  )
  return { text: document.querySelector('main')?.textContent ?? '', does }
}
let on = (s: Partial<State>) =>
  shown({ space: 'jeff', link: 'connected', ...s })

test('signed out, the panel offers to sign in', () => {
  equal(shown({ signed: false }), {
    text: 'yaks.appSees <pages>.Sign in to yaks.app',
    does: ['signin'],
  })
})

test('signed in without a space, the panel asks which', () => {
  equal(shown({}).does, ['space'])
})

test("the tab's site is shared or not, and a page off the web can't be", () => {
  let consent = { sites: ['https://a.com'] }
  let shared = on({ consent, tab: 'https://a.com/x' })
  equal(shared.text.includes('jeff.yaks.appConnected'), true)
  equal(shared.text.includes('a.comShared'), true)
  equal(shared.does, [
    'revoke https://a.com',
    'change',
    'signout',
    'revoke https://a.com',
  ])
  let other = on({ consent, tab: 'https://b.com/' })
  equal(other.text.includes('b.comNot shared'), true)
  equal(other.does.at(-1), 'allow https://b.com')
  equal(on({ tab: 'chrome://newtab/' }).text.includes('can’t be shared'), true)
})

test('a site the agent asks for is asked about', () => {
  let asking = on({ consent: { sites: [], asking: 'https://b.com' } })
  equal(asking.text.includes('Share b.com?'), true)
  equal(asking.does.slice(-2), ['allow https://b.com', 'dismiss'])
})

test('a screenshot waiting on the person says where to click', () => {
  let { text } = on({ lend: 'https://b.com' })
  equal(text.includes('Your agent wants a screenshot of b.com'), true)
  equal(text.includes('click the button there'), true)
})

test('a step waiting on the person asks Do it, in words it can’t mark up', () => {
  let { text, does } = on({
    confirm: { site: 'https://shop.com', doing: 'Click the button “<Pay>”' },
  })
  equal(text.includes('Do this on shop.com?'), true)
  equal(text.includes('Click the button “<Pay>”'), true)
  equal(does.slice(-2), ['yes', 'no'])
})

test('the chat is framed once signed in to a space, on a host that has one', () => {
  equal(chatting(YAKS, { signed: true, space: 'jeff' }), true)
  equal(chatting(YAKS, { signed: true }), false)
  equal(
    chatting({ ...YAKS, panel: undefined }, { signed: true, space: 'jeff' }),
    false,
  )
})
