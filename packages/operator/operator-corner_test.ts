// What the Operator's chat on an app's page tells its frame of the page.
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup } from 'react-dom/server'
import { sidecar } from '@yaks/ux/sidecar'
import { appSidecarView } from './app-sidecar-view.ts'
import { entityReference } from './entry-actions.ts'
import { CHAT, operatorCorner } from './operator-corner.ts'
import { pageContext, PANEL_MESSAGE, pictured } from './operator-panel.ts'
import { viewportOf } from './operator-page-context.ts'
import { type Eye, frameCamera } from '@yaks/platform/draft-frame-browser'

test("a page's picture keeps its size before it is made", () => {
  let page = { page: 'https://a.yaks.app/', title: '' }
  let at = (width: number, height: number, ratio?: number) => {
    let viewport = { width, height, device: '', theme: '' }
    let shot = pictured({ ...page, viewport }, ratio)
    return [shot?.width, shot?.height]
  }
  equal(at(1080, 810), [1080, 810])
  equal(at(390, 844, 2), [780, 1688])
  equal(at(390, 844, 4), [1170, 2532])
  equal(pictured(page), null)
})

test("the page's size goes with the panel's view, so its picture is sized at once", () => {
  let phone = {
    innerWidth: 390,
    innerHeight: 844,
    matchMedia: (query: string) => ({ matches: !query.includes('dark') }),
  } as unknown as Window
  let page = {
    page: 'https://a.yaks.app/',
    title: 'A',
    viewport: viewportOf(phone),
  }
  let seen = pageContext(page, 'https://a.yaks.app')!
  equal(seen.viewport, {
    width: 390,
    height: 844,
    device: 'phone',
    theme: 'light',
  })
  equal(pictured(seen, 3)?.width, 1170)
})

let still = { warm: () => Promise.resolve(), take: () => Promise.resolve(null) }

let app = (restored = false, eye: Eye = still, query = '') => {
  let { document, window } = parseHTML(`<html><body>
    <button data-ask-entity="lentil" data-ask-title="Lentil soup">Ask</button>
    ${renderToStaticMarkup(appSidecarView())}
  </body></html>`)
  let location = Object.assign(
    new URL('https://ada.yaks.app/recipes/' + query),
    {
      assigned: [] as string[],
      assign(to: URL | string) {
        this.assigned.push(String(to))
      },
    },
  )
  let win = Object.assign(new EventTarget(), {
    location,
    MutationObserver: window.MutationObserver,
    CustomEvent: window.CustomEvent,
    matchMedia: () => ({ matches: false }),
    sessionStorage: { getItem: () => String(restored), setItem: () => {} },
    history: {
      state: null,
      replaceState: (_: unknown, __: string, to: string) => {
        location.href = to
      },
    },
  })
  Object.defineProperty(document, 'defaultView', { value: win })
  let host = document.querySelector<HTMLElement>('.Sidecar')!
  let side = sidecar(host)
  let platform = 'https://yaks.app'
  let tab = host.querySelector<HTMLElement>('[data-item=chat]')!
  operatorCorner({
    host,
    side,
    api: location.pathname,
    at: location.href,
    pane: host.querySelector<HTMLElement>('[data-pane=chat]')!,
    tab,
    ask: platform + '/ada/operator?app=recipes',
    context: () => ({ page: location.href, title: 'Recipes' }),
  }, eye)
  let views: {
    open: boolean
    page: { page: string }
    entity?: { eid: string; title: string }
  }[] = []
  let sent: string[] = []
  let told: Record<string, unknown>[] = []
  let source = {
    postMessage: (
      m: typeof views[number] & { name: string; type: string },
      to: string,
    ) => {
      if (to != platform || m.name != PANEL_MESSAGE) return
      sent.push(m.type)
      told.push(m)
      if (m.type == 'view') views.push(m)
    },
  }
  Object.defineProperty(host.querySelector('iframe')!, 'contentWindow', {
    value: source,
  })
  let say = (type: string, origin = platform, more = {}) =>
    win.dispatchEvent(Object.assign(new Event('message'), {
      source,
      origin,
      data: { name: PANEL_MESSAGE, type, operator: 'Elihu', ...more },
    }))
  return {
    ask: document.querySelector('button')!,
    host,
    side,
    tab,
    sent,
    told,
    say,
    views,
    document,
    location,
  }
}

test("an alert's link opens the chat, and leaves the app's own address", () => {
  let { side, location } = app(false, still, '?day=2&_yak_chat=1')
  equal(side.state().open, CHAT)
  equal(location.href, 'https://ada.yaks.app/recipes/?day=2')
})

test('an app menu opens the chat and passes its entity only once, even when the frame is loading', () => {
  let { ask, side, say, views, document, location } = app()
  ask.click()
  equal(side.state().open, CHAT)
  say('ready', location.origin)
  equal(views, [])
  say('ready')
  equal(document.documentElement.dataset.operatorName, 'Elihu')
  equal(views[0].open, true)
  equal(views[0].page.page, location.href)
  equal(views[0].entity, { eid: 'lentil', title: 'Lentil soup' })
  ask.dataset.askEntity = 'bean'
  ask.dataset.askTitle = 'Bean soup'
  ask.click()
  side.move({ type: 'close' })
  side.move({ type: 'open', name: CHAT })
  equal(views.map((v) => v.entity?.eid), [
    'lentil',
    'bean',
    undefined,
    undefined,
  ])
  side.stop()
})

test('the chat frame learns its view before taking focus, including after a ticket renewal', async () => {
  let { tab, sent, say, side } = app()
  tab.click()
  await Promise.resolve()
  equal(sent, [])
  say('ready')
  await Promise.resolve()
  equal(sent, ['view', 'focus'])
  tab.click()
  say('renew')
  tab.click()
  await Promise.resolve()
  equal(sent, ['view', 'focus', 'view'])
  say('ready')
  await Promise.resolve()
  equal(sent.slice(-2), ['view', 'focus'])
  side.stop()
})

test('a restored chat stays open without taking focus', async () => {
  let { sent, say, side } = app(true)
  say('ready')
  await Promise.resolve()
  equal(side.state().open, CHAT)
  equal(sent, ['view'])
  side.stop()
})

test('an app entity reference preserves the id and keeps draft separators out', () => {
  let id = crypto.randomUUID()
  equal(entityReference(id, ' Soup '), { id, text: 'Soup', entity: true })
  equal(entityReference('soup:reply:other', 'Soup'), undefined)
  equal(entityReference(id, {}), undefined)
})

let jpeg = new Blob(['picture'], { type: 'image/jpeg' })

test("a message from the app's chat carries the page's picture beside its outline, the draft's own on a draft's frame page", async () => {
  let frame = {
    postMessage: (m: { 'yak-picture': string }) =>
      queueMicrotask(() =>
        globalThis.dispatchEvent(Object.assign(new Event('message'), {
          source: frame,
          data: {
            'yak-picture': m['yak-picture'],
            image: jpeg,
            summary: 'Lists',
          },
        }))
      ),
  }
  let shown = {
    contentWindow: frame,
    ownerDocument: { defaultView: globalThis },
  }
  let eye = frameCamera(shown as unknown as HTMLIFrameElement)
  let { say, side, told } = app(false, eye)
  side.move({ type: 'open', name: CHAT })
  say('ready')
  say('snapshot', undefined, { id: 's', screen: true })
  await new Promise((done) => setTimeout(done, 10))
  let shot = told.find((m) => m.type == 'snapshot')!
  equal([shot.id, shot.image, shot.summary], ['s', jpeg, 'Lists'])
})

test("the Operator's draft of the app opens the person's own link to it at the page they are on", () => {
  let { side, say, location } = app()
  side.move({ type: 'open', name: CHAT })
  say('ready')
  let draft = '0db72d45-7f6a-4c1e-9b2a-3870ffda1c2b'
  location.pathname = '/recipes/lists/a1'
  say('go', undefined, {
    to: { kind: 'draft', app: 'recipes', draft },
    chosen: true,
  })
  let [to] = location.assigned.map((href) => new URL(href))
  equal(
    [to?.origin, to?.pathname, Object.fromEntries(to?.searchParams ?? [])],
    ['https://yaks.app', '/manage/account/reach/draft-preview', {
      app: 'recipes',
      draft,
      space: 'ada',
      path: 'lists/a1',
    }],
  )
  side.stop()
})

test("an offer moves the page unasked while the person is in the side-car, which the corner's shadow root holds", () => {
  let { host, side, say, location } = app()
  side.move({ type: 'open', name: CHAT })
  say('ready')
  let draft = '0db72d45-7f6a-4c1e-9b2a-3870ffda1c2b'
  let within = false
  // The page's focused element is the corner's host, never the side-car's:
  // only the side-car's :focus-within says the person is in it.
  Object.defineProperty(host, 'matches', {
    value: (selector: string) => selector == ':focus-within' && within,
  })
  let offer = () =>
    say('go', undefined, { to: { kind: 'draft', app: 'recipes', draft } })
  offer()
  within = true
  offer()
  equal(location.assigned.length, 1)
  equal(new URL(location.assigned[0]).searchParams.get('draft'), draft)
  side.stop()
})
