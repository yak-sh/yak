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

let app = (restored = false) => {
  let { document, window } = parseHTML(`<html><body>
    <button data-ask-entity="lentil" data-ask-title="Lentil soup">Ask</button>
    ${renderToStaticMarkup(appSidecarView())}
  </body></html>`)
  let location = new URL('https://ada.yaks.app/recipes/')
  let win = Object.assign(new EventTarget(), {
    location,
    MutationObserver: window.MutationObserver,
    CustomEvent: window.CustomEvent,
    matchMedia: () => ({ matches: false }),
    sessionStorage: { getItem: () => String(restored), setItem: () => {} },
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
    pane: host.querySelector<HTMLElement>('[data-pane=chat]')!,
    tab,
    ask: platform + '/ada/operator?app=recipes',
    context: () => ({ page: location.href, title: 'Recipes' }),
  }, { warm: () => Promise.resolve(), take: () => Promise.resolve(null) })
  let views: {
    open: boolean
    page: { page: string }
    entity?: { eid: string; title: string }
  }[] = []
  let sent: string[] = []
  let source = {
    postMessage: (
      m: typeof views[number] & { name: string; type: string },
      to: string,
    ) => {
      if (to != platform || m.name != PANEL_MESSAGE) return
      sent.push(m.type)
      if (m.type == 'view') views.push(m)
    },
  }
  Object.defineProperty(host.querySelector('iframe')!, 'contentWindow', {
    value: source,
  })
  let say = (type: string, origin = platform) =>
    win.dispatchEvent(Object.assign(new Event('message'), {
      source,
      origin,
      data: { name: PANEL_MESSAGE, type, operator: 'Elihu' },
    }))
  return {
    ask: document.querySelector('button')!,
    side,
    tab,
    sent,
    say,
    views,
    document,
    location,
  }
}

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
