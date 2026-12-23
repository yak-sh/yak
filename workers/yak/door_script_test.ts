// Going to sign in from the home page (@yaks/platform/home door.js), run over
// index.html: the sign-in's own page, as signin-pages.ts draws it, comes in
// to the hero, and Back takes it out again.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { DOMParser, parseHTML } from 'linkedom'
import { PAUSE, PRIVACY } from '@yaks/replay/privacy'
import { doorScript } from '@yaks/platform/home/assets'
import { page as home } from './site/mod.ts'
import { askEmail } from './signin-pages.ts'

let code = await Deno.readTextFile(doorScript)
let signIn = await askEmail({}).text()

// The home page with door.js running, the sign-in answering as `answer`
// says: where the sign-in sends the browser, and what it draws.
let opened = ({ at = '/login', calm = false } = {}) => {
  let { document } = parseHTML(home('index.html'))
  let on: Record<string, (e: unknown) => void> = {}
  let seen = { pushed: [] as string[], went: [] as string[], turned: 0 }
  let scope = {
    document,
    DOMParser,
    location: {
      href: 'https://yaks.app/',
      origin: 'https://yaks.app',
      assign: (to: string) => seen.went.push(to),
    },
    history: {
      pushState: (_: unknown, __: string, to: string) => seen.pushed.push(to),
      back: () => on.popstate({ state: null }),
    },
    matchMedia: () => ({ matches: calm }),
    fetch: () =>
      Promise.resolve({
        ok: true,
        url: new URL(at, 'https://yaks.app').href,
        text: () => Promise.resolve(signIn),
      }),
    addEventListener: (type: string, f: (e: unknown) => void) => on[type] = f,
    dispatchEvent: (e: Event) => e.type == 'sky-turn' && seen.turned++,
    Event: document.defaultView!.Event,
    setTimeout: (f: () => void) => queueMicrotask(f),
    scrollTo: () => {},
    scrollY: 0,
  }
  new Function('scope', `with (scope) {${code}}`)(scope)
  let press = async (selector: string, keys = {}) => {
    let e = {
      target: document.querySelector(selector),
      button: 0,
      defaultPrevented: false,
      preventDefault: () => e.defaultPrevented = true,
      ...keys,
    }
    on.click(e)
    await new Promise((r) => setTimeout(r, 0))
    return e.defaultPrevented
  }
  let body = document.querySelector('.Story_Page') as HTMLElement
  let hero = () => document.querySelector('.Story_Hero .Home_Words')!
  return { document, body, hero, press, seen, on }
}

test('the home page’s sign-in link opens the sign-in in the hero, and Back closes it', async () => {
  let { document, body, hero, press, seen, on } = opened()
  let title = document.title
  let privacy: Array<[boolean, boolean]> = []
  document.addEventListener(PRIVACY, () =>
    privacy.push([
      document.documentElement.hasAttribute(PAUSE),
      !!hero().querySelector('.Door_Words'),
    ]))
  assert(await press('.Nav_SignIn'))
  assertEquals(body.dataset.door, 'in')
  assert(
    hero().querySelector('.Door_Words form[action="/login"] #sign-in-address'),
  )
  assertEquals(document.title, 'Sign in or sign up · yaks.app')
  assertEquals(seen.pushed, ['https://yaks.app/login'])
  assertEquals(seen.turned, 1)
  assertEquals(seen.went, [])

  on.popstate({ state: null })
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(body.dataset.door, undefined)
  assertEquals(hero().querySelector('.Door_Words'), null)
  assertEquals(document.title, title)
  assertEquals(seen.turned, 2)
  assertEquals(privacy, [[true, false], [false, false]])

  // and Forward opens it again, without another address
  on.popstate({ state: { door: 'https://yaks.app/login' } })
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(body.dataset.door, 'in')
  assertEquals(seen.pushed.length, 1)
})

test('the sign-in in the hero goes home by Back', async () => {
  let { body, hero, press } = opened()
  await press('.Nav_SignIn')
  assert(await press('.Door_Words .Away'))
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(body.dataset.door, undefined)
  assertEquals(hero().querySelector('.Door_Words'), null)
})

test('the yak hops as the sign-in comes in, except for anyone who asks for less motion', async () => {
  for (let calm of [false, true]) {
    let { document, press } = opened({ calm })
    let yak = document.querySelector('.Story_Hero .Hello_Yak') as HTMLElement
    let cheered = false
    new (document.defaultView as unknown as typeof globalThis).MutationObserver(
      () => cheered ||= 'cheer' in yak.dataset,
    ).observe(yak, { attributes: true })
    await press('.Nav_SignIn')
    await new Promise((r) => setTimeout(r, 0))
    assertEquals(cheered, !calm, calm ? 'calm' : 'moving')
  }
})

test('a press the sign-in answers elsewhere, or with a key held, is the browser’s', async () => {
  let elsewhere = opened({ at: '/manage/ada' })
  assert(await elsewhere.press('.Nav_SignIn'))
  assertEquals(elsewhere.seen.went, ['https://yaks.app/login'])
  assertEquals(elsewhere.body.dataset.door, undefined)
  assertEquals(elsewhere.seen.pushed, [])

  let held = opened()
  assertEquals(await held.press('.Nav_SignIn', { metaKey: true }), false)
  assertEquals(held.body.dataset.door, undefined)
})

test('Sign up or Sign in pressed while the sign-in stands keeps it, and puts the cursor in its box', async () => {
  let { document, body, press, seen } = opened()
  await press('.Nav_SignIn')
  let focused = 0
  document.querySelector<HTMLElement>('#sign-in-address')!.focus = () =>
    focused++
  for (let [i, link] of ['.Nav_SignUp', '.Nav_SignIn'].entries()) {
    assert(await press(link), link)
    assertEquals(body.dataset.door, 'in')
    assertEquals(seen.pushed, ['https://yaks.app/login'])
    assertEquals(seen.went, [])
    assertEquals(focused, i + 1)
  }
})

test('the sign-in’s words take the room the hero’s words had, so the yak and his line stay put', async () => {
  let { document, hero, press } = opened()
  let words = () => document.querySelector('.Door_Words') as HTMLElement
  let div = Object.getPrototypeOf(hero())
  let was = div.getBoundingClientRect
  // the hero 569px tall with its own words, 415px with the sign-in's 300px
  div.getBoundingClientRect = function (this: Element) {
    return { height: this == hero() ? (words() ? 415 : 569) : 300 }
  }
  try {
    await press('.Nav_SignIn')
  } finally {
    div.getBoundingClientRect = was
  }
  assertEquals(words().style.getPropertyValue('--room'), '454px')
})
