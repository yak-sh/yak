// The forms that run each ceremony, against a browser whose passkey calls
// and fetches are stood in for.
import { equal, lend, test, until } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { bind } from './browser.ts'

let page = (forms: string) => {
  let { document, window } = parseHTML(
    `<html><body><input id="a" autocomplete="username webauthn">${forms}</body></html>`,
  )
  return { document, window }
}

let SIGN_IN =
  '<form data-passkey="sign-in" data-passkey-options="/opts" action="/in" method="post" hidden><p data-passkey-said></p></form>'
let ADD =
  '<form data-passkey="add" data-passkey-options="/opts" action="https://yaks.app/add" method="post" hidden><p data-passkey-said></p></form>'

// A browser that can do passkeys: each call it was asked, answered by
// `answer` for its mediation, and each fetch, answered by `fetched`.
let browser = (
  answer: (mediation?: string) => Promise<unknown>,
  fetched: (url: string, init?: RequestInit) => Response = () =>
    Response.json({ challenge: 'AA', rpId: 'yaks.app' }),
) => {
  let asked: string[] = []
  let fetches: { url: string; body?: URLSearchParams }[] = []
  let credential = (o: { mediation?: string }) => {
    asked.push(o.mediation ?? 'create')
    return answer(o.mediation)
  }
  let gone = [
    lend(
      'PublicKeyCredential',
      Object.assign(function () {}, {
        isConditionalMediationAvailable: () => Promise.resolve(true),
        parseRequestOptionsFromJSON: (o: unknown) => o,
        parseCreationOptionsFromJSON: (o: unknown) => o,
      }),
    ),
    lend('navigator', { credentials: { get: credential, create: credential } }),
    lend('fetch', (url: string, init?: RequestInit) => {
      fetches.push({ url, body: init?.body as URLSearchParams })
      return Promise.resolve(fetched(url, init))
    }),
  ]
  return { asked, fetches, [Symbol.dispose]: () => gone.forEach((g) => g()) }
}

// A global lent until the block ends.
let lent = (name: string, value: unknown) => ({
  [Symbol.dispose]: lend(name, value),
})

let answered = (id: string) => ({ toJSON: () => ({ id, type: 'public-key' }) })

test('the address field offers passkeys in its autofill, and the one chosen signs in', async () => {
  let { document } = page(SIGN_IN)
  let form = document.querySelector('form')!
  let sent: string[] = []
  form.submit = () => sent.push(form.querySelector('input')!.value)
  using b = browser(() => Promise.resolve(answered('k1')))
  bind(document)
  await until(() => sent.length)
  equal(b.asked, ['conditional'])
  equal(form.hidden, false)
  equal(JSON.parse(sent[0]), { id: 'k1', type: 'public-key' })
})

test('a passkey made is posted, and the page it answers with followed', async () => {
  let { document, window } = page(ADD)
  let went: string[] = []
  using _ = lent('location', { assign: (to: string) => went.push(to) })
  using b = browser(
    () => Promise.resolve(answered('k2')),
    (url) =>
      url == '/opts'
        ? Response.json({ challenge: 'AA' })
        : Object.defineProperty(new Response(null), 'url', {
          value: 'https://yaks.app/manage/account/profile',
        }),
  )
  bind(document)
  document.querySelector('form')!.dispatchEvent(
    new window.Event('submit', { bubbles: true, cancelable: true }),
  )
  await until(() => went.length)
  equal(b.asked, ['create'])
  equal(b.fetches.map((f) => f.url), ['/opts', 'https://yaks.app/add'])
  equal(JSON.parse(String(b.fetches[1].body!.get('passkey'))).id, 'k2')
  equal(went, ['https://yaks.app/manage/account/profile'])
})

test('a passkey refused is said, and one the person cancelled is not', async () => {
  for (
    let [failure, said] of [
      [new DOMException('no', 'NotAllowedError'), ''],
      [new Error('That passkey is no good.'), 'That passkey is no good.'],
    ] as const
  ) {
    let { document, window } = page(ADD)
    using _ = browser(() => Promise.reject(failure))
    bind(document)
    let form = document.querySelector('form')!
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    )
    await new Promise((r) => setTimeout(r, 0))
    equal(form.querySelector('[data-passkey-said]')!.textContent, said)
  }
})

test('a browser without passkeys leaves the forms hidden', () => {
  let { document } = page(SIGN_IN + ADD)
  using _ = lent('PublicKeyCredential', undefined)
  bind(document)
  equal([...document.querySelectorAll('form')].map((f) => f.hidden), [
    true,
    true,
  ])
})
