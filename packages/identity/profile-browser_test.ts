import { equal, test } from '@yaks/testing'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { createElement as h } from 'react'
import { parseHTML } from 'linkedom'
import type { Bundle } from '@yaks/graph'
import { WriteRefused, WriteUnknown } from '@yaks/client'
import { CallError } from '@yaks/tools/errors'
import { bindProfile } from './profile-browser.ts'
import { type Browser, type ProfileView, profileView } from './profile-view.ts'
import {
  ACCOUNT,
  type Account,
  accountRow,
  CHAT_LINKS,
  type ChatLink,
  chatLinkRows,
  ownPasskeyRows,
  PASSKEYS,
  SIGNED_IN,
  signedInRows,
} from '@yaks/dashboard/account-rows'
import { type Picked, SIDE_SPACES, spaceRows } from '@yaks/dashboard/side-rows'
import { SAVE_THROUGH, type SavingForm } from '@yaks/dashboard/page-parts'
import { graph } from '../dashboard/page-graph_fixture_test.ts'

let ADA = 'person-ada'
let view: ProfileView = {
  person: ADA,
  apex: 'yaks.app',
  session: 'here',
}
let ada: Account = { name: 'Ada', email: 'a@x', hidden: false }
let space = (slug: string, own = false): Picked & { eid: string } => ({
  eid: `space-${slug}`,
  slug,
  title: slug,
  owner: true,
  own,
})
let browser = (eid: string, agent = 'Firefox'): Browser => ({ eid, agent })
let discord = (...accounts: string[]): ChatLink => ({
  platform: 'Discord',
  integration: 'discord-account',
  accounts,
})
let spaces = [space('home', true), space('shop')]
let browsers = [browser('here'), browser('phone', 'Safari')]

// The Profile view as the server draws it.
let page = () => {
  let html = renderToString(
    h(
      'div',
      { 'data-view': 'profile', 'data-profile-view': JSON.stringify(view) },
      profileView(view, ada, spaces, browsers, [discord()]),
    ),
  )
  let { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  return {
    window,
    root: document.querySelector<HTMLElement>('[data-view]')!,
  }
}

// The graph holding the rows the page was drawn from, writes answered by
// `answer`.
let held = (
  answer: (b: Bundle[]) => Promise<Bundle[]> = (b) => Promise.resolve(b),
) => {
  let g = graph(answer)
  g.set(ACCOUNT, [accountRow(ADA, ada)])
  g.set(SIDE_SPACES, spaceRows(ADA, spaces))
  g.set(SIGNED_IN, signedInRows(browsers))
  g.set(CHAT_LINKS, chatLinkRows(ADA, [discord()]))
  g.set(PASSKEYS, ownPasskeyRows([{ eid: 'key-1', agent: 'Safari' }]))
  return g
}

let shown = (root: HTMLElement) => ({
  name: root.querySelector<HTMLInputElement>('[name=name]')!.getAttribute(
    'value',
  ),
  first: [...root.querySelectorAll('[name=first] option')].map((o) =>
    `${o.getAttribute('value')}${o.hasAttribute('selected') ? '*' : ''}`
  ),
  browsers: [...root.querySelectorAll('[data-sign-out]')].map((f) =>
    f.getAttribute('data-sign-out')
  ),
  passkeys: [...root.querySelectorAll('input[name=passkey]')].map((i) =>
    i.getAttribute('value')
  ),
  links: [...root.querySelectorAll('form[method=get]')].map((f) =>
    f.closest('.Card')!.querySelector('p')!.textContent
  ),
})

let saveOf = (root: HTMLElement) =>
  root.querySelector<SavingForm>('form[data-save]')![SAVE_THROUGH]!

let body = (fields: Record<string, string>) => {
  let b = new FormData()
  for (let [k, v] of Object.entries(fields)) b.append(k, v)
  return b
}

let submit = (
  root: HTMLElement,
  window: { Event: typeof Event },
  session: string,
) =>
  root.querySelector(`[data-sign-out="${session}"]`)!.dispatchEvent(
    new window.Event('submit', { bubbles: true, cancelable: true }),
  )

let flush = () => new Promise((r) => setTimeout(r, 0))

test('the Profile page draws again as its rows move: a name from another tab, a space, a browser gone, a passkey removed, an account linked', () => {
  let { root } = page()
  let g = held()
  bindProfile(root, g)
  equal(shown(root), {
    name: 'Ada',
    first: ['home*', 'shop'],
    browsers: ['here', 'phone', 'all'],
    passkeys: ['key-1'],
    links: [
      'Link your Discord account so your Operator can recognize messages from that account.',
    ],
  })
  g.set(ACCOUNT, [accountRow(ADA, { ...ada, name: 'Ada L' })])
  g.set(SIDE_SPACES, spaceRows(ADA, [space('home'), space('shop', true)]))
  g.set(SIGNED_IN, signedInRows([browser('here')]))
  g.set(CHAT_LINKS, chatLinkRows(ADA, [discord('ada#1', 'ada#2')]))
  g.set(PASSKEYS, [])
  equal(shown(root), {
    name: 'Ada L',
    first: ['home', 'shop*'],
    browsers: ['here', 'all'],
    passkeys: [],
    links: [
      'Linked as ada#1, ada#2. Your Operator can recognize messages from the linked account.',
    ],
  })
})

test('a name drawn empty fills when the account arrives, keeping what was typed, and a blank name never saves over it', async () => {
  let drawnEmpty = (typing?: string) => {
    let html = renderToString(
      h(
        'div',
        { 'data-view': 'profile', 'data-profile-view': JSON.stringify(view) },
        profileView(view, { ...ada, name: '' }, spaces, browsers, []),
      ),
    )
    let { document } = parseHTML(`<html><body>${html}</body></html>`)
    let root = document.querySelector<HTMLElement>('[data-view]')!
    let field = root.querySelector<HTMLInputElement>('[name=name]')!
    // Linkedom keeps a field's value in its attribute; typing in a browser
    // leaves the attribute as drawn.
    if (typing) {
      Object.defineProperty(field, 'value', { value: typing, writable: true })
    }
    return { root, field }
  }
  let empty = drawnEmpty()
  let g = held()
  bindProfile(empty.root, g)
  let name = empty.root.querySelector<HTMLInputElement>('[name=name]')!
  equal([name.value, name.getAttribute('placeholder')], ['Ada', ''])
  let typed = drawnEmpty('Ada Lovelace')
  bindProfile(typed.root, held())
  equal(
    typed.root.querySelector<HTMLInputElement>('[name=name]')!.value,
    'Ada Lovelace',
  )
  await saveOf(empty.root)(body({ name: ' ', presence: 'shown' }))
  equal(g.wrote.map((b) => (b[0].account as Account).name), ['Ada'])
})

test("Connect leaves to sign in there, asking for the platform's link", () => {
  let { root } = page()
  let form = root.querySelector<HTMLFormElement>('form[method=get]')!
  equal(
    [
      form.getAttribute('action'),
      ...[...form.querySelectorAll('input')]
        .map((i) => `${i.getAttribute('name')}=${i.getAttribute('value')}`),
    ],
    [
      '/manage/account/profile',
      'link=discord-account',
      'enable=discord-account',
    ],
  )
})

test('until its account is in, the Profile page stays as the server drew it', () => {
  let { root } = page()
  let before = root.innerHTML
  bindProfile(root, graph((b) => Promise.resolve(b)))
  equal(root.innerHTML, before)
})

test('Profile saves the selected skin and follows changes in another tab', async () => {
  let { root } = page()
  let g = held()
  let doc = root.ownerDocument
  let link = doc.createElement('link')
  link.rel = 'stylesheet'
  link.dataset.skins = JSON.stringify({
    clover: '/clover.css',
    pencil: '/pencil.css',
  })
  link.href = '/clover.css'
  doc.head.append(link)
  let picked = () => [
    root.querySelector('[name=skin] option[selected]')?.textContent,
    link.getAttribute('href'),
  ]
  equal(picked(), ['Clover', '/clover.css'])
  bindProfile(root, g)
  await saveOf(root)(body({ skin: 'pencil' }))
  equal((g.wrote[0][0].account as Account).skin, 'pencil')
  g.set(ACCOUNT, [accountRow(ADA, { ...ada, skin: 'pencil' })])
  equal(picked(), ['Pencil', '/pencil.css'])
  g.set(ACCOUNT, [accountRow(ADA, ada)])
  equal(picked(), ['Clover', '/clover.css'])
})

test('the Save bar writes the whole account through the page graph', async () => {
  let { root } = page()
  let g = held()
  bindProfile(root, g)
  await saveOf(root)(
    body({ name: 'Ada L', presence: 'hidden', first: 'shop' }),
  )
  equal(g.wrote.map((b) => b[0].account), [
    { name: 'Ada L', email: 'a@x', hidden: true, first: 'shop' },
  ])
})

test('a save the door refuses, or never hears, is said on the bar, not reported', async () => {
  for (
    let [error, said] of [
      [
        new WriteRefused([], { error: 'arguments', message: 'Too long.' }),
        'Too long.',
      ],
      [
        new WriteUnknown([], new Error('offline')),
        'Account settings could not be saved. The form still has your changes. Try again.',
      ],
    ] as const
  ) {
    let { root } = page()
    bindProfile(root, held(() => Promise.reject(error)))
    let thrown = await saveOf(root)(body({ name: 'A' })).catch((e) => e)
    equal([thrown instanceof CallError, thrown.message], [true, said])
  }
})

test('a browser is signed out through the page graph, and every one leaves for sign-in', async () => {
  let { root, window } = page()
  let g = held()
  let left = 0
  bindProfile(root, g, () => left++)
  submit(root, window, 'phone')
  await flush()
  equal(left, 0)
  submit(root, window, 'all')
  await flush()
  equal(g.wrote.map((b) => b[0].signOut), [
    { session: 'phone' },
    { session: 'all' },
  ])
  equal(left, 1)
})

test('a sign-out refused says why, and stays on the page', async () => {
  let { root, window } = page()
  let left = 0
  bindProfile(
    root,
    held(() =>
      Promise.reject(
        new WriteRefused([], { error: 'access', message: 'Sign in again.' }),
      )
    ),
    () => left++,
  )
  submit(root, window, 'all')
  await flush()
  let said = root.querySelector('[data-sign-out="all"]')!
    .closest('.Card')?.querySelector('[role=alert]')
  equal(
    [said?.textContent, said?.closest('[hidden]') ?? null, left],
    ['Sign in again.', null, 0],
  )
})
