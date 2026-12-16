import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { markup } from '@yaks/html'
import { SiteDashboard } from './site-header.ts'
import { FEEDBACK_PILL } from './skins.ts'
import { INVITE_CODE, island } from './site-nav.ts'

let page = (
  prerendering = false,
  who: unknown = null,
  pencil?: string,
  { body = '', remembered = true } = {},
) => {
  let { document, Event } = parseHTML(
    `<html><head><script data-yak-at="/" data-yak-version="7"></script></head><body>${
      markup(h(SiteDashboard, null))
    }${body}</body></html>`,
  )
  Object.assign(document, { prerendering })
  let module = Promise.withResolvers<{
    ready: (link: Element, to: string, first: Promise<Response>) => () => void
  }>()
  let prefetch = Promise.withResolvers<Response>()
  let opened = Promise.withResolvers<string>()
  let requests: string[] = []
  let fallback: string[] = []
  let script = island('/ready.js', pencil).slice(
    '<script>'.length,
    -'</script>'.length,
  )
    .replace('import(', 'load(')
  new Function('document', 'localStorage', 'fetch', 'location', 'load', script)(
    document,
    { getItem: () => remembered ? '1' : null, setItem() {}, removeItem() {} },
    (to: string) => {
      requests.push(to)
      if (to.startsWith('/login/who') && who) {
        return Promise.resolve(Response.json(who))
      }
      return to == '/manage' ? prefetch.promise : new Promise(() => {})
    },
    { assign: (to: string) => fallback.push(to) },
    () => module.promise,
  )
  let tap = () => {
    let press = new Event('click', { bubbles: true, cancelable: true })
    document.querySelector('.Nav_Open')!.dispatchEvent(press)
    return press.defaultPrevented
  }
  let activate = () => {
    Object.assign(document, { prerendering: false })
    document.dispatchEvent(new Event('prerenderingchange'))
  }
  return {
    activate,
    tap,
    module,
    prefetch,
    opened,
    requests,
    fallback,
    document,
  }
}

test('an early Dashboard tap joins the document already being prefetched', async () => {
  let { tap, module, prefetch, opened, requests, fallback } = page()
  assertEquals(tap(), true)
  assertEquals(requests, ['/login/who?dashboard', '/manage'])
  module.resolve({
    ready: (_link, _to, first) => async () => {
      opened.resolve(await (await first).text())
    },
  })
  prefetch.resolve(new Response('The chat'))
  assertEquals(await opened.promise, 'The chat')
  assertEquals(fallback, [])
})

test('a prerendered Home waits for activation to check sign-in and warm the Operator', () => {
  let { activate, requests } = page(true)
  assertEquals(requests, [])
  activate()
  activate()
  assertEquals(requests, ['/login/who?dashboard', '/manage'])
})

// A page of the home app is the same for everyone; its writer's check answers
// the pencil's tag, which the island draws with the page's release.
test('a home app page draws the pencil its sign-in check answers, and only that page', async () => {
  let who = {
    signedIn: true,
    pencil: { 'data-yak-edit': '/ada/chat?app=home', 'data-yak-api': '/home/' },
  }
  let drawn = async (pencil?: string) => {
    let { document, requests } = page(false, who, pencil)
    await new Promise((done) => setTimeout(done))
    let tag = document.querySelector('script[data-yak-edit]')
    return {
      asked: requests[0],
      tag: tag && [
        tag.getAttribute('src'),
        tag.getAttribute('data-yak-api'),
        tag.getAttribute('data-yak-version'),
      ],
    }
  }
  assertEquals(await drawn('/edit.js'), {
    asked: '/login/who?dashboard&pencil',
    tag: ['/edit.js', '/home/', '7'],
  })
  assertEquals(await drawn(), { asked: '/login/who?dashboard', tag: null })
})

test('a remembered login cannot give a signed-out home page a feedback pill', async () => {
  let { document } = page(false, { signedIn: false }, '/edit.js')
  await new Promise((done) => setTimeout(done))
  assertEquals(document.querySelector('script[src="/edit.js"]'), null)
})

test('a signed-in reader gets the feedback pill from the home page check', async () => {
  let { document } = page(false, {
    signedIn: true,
    pencil: { 'data-yak-sidecar': FEEDBACK_PILL },
  }, '/edit.js')
  await new Promise((done) => setTimeout(done))
  let tag = document.querySelector('script[data-yak-sidecar]')!
  assertEquals(tag.getAttribute('data-yak-sidecar'), FEEDBACK_PILL)
  assertEquals(tag.hasAttribute('data-yak-edit'), false)
})

// What only a person signed in may see (their invite code) is asked for only
// once the page knows they are.
test('an image only a person signed in may see loads once they are known to be', async () => {
  let body = `<img data-signed-src="${INVITE_CODE}">`
  let src = async (who: unknown, remembered: boolean) => {
    let { document } = page(false, who, undefined, { body, remembered })
    await new Promise((done) => setTimeout(done))
    return document.querySelector('img')!.getAttribute('src')
  }
  assertEquals(await src(null, true), INVITE_CODE)
  assertEquals(await src({ signedIn: true }, false), INVITE_CODE)
  assertEquals(await src({ signedIn: false }, false), null)
})
