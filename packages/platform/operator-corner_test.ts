// What the Operator's chat on an app's page tells its frame of the page.
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { sidecar } from '@yaks/ux/sidecar'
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

let app = () => {
  let { document, window } = parseHTML(`<html><body>
    <button data-ask-entity="lentil" data-ask-title="Lentil soup">Ask</button>
    <aside><div class="Sidecar_Pane" data-pane="chat"></div>
    <button class="Sidecar_Item" data-item="chat"></button></aside>
  </body></html>`)
  let location = new URL('https://ada.yaks.app/recipes/')
  let win = Object.assign(new EventTarget(), {
    location,
    CustomEvent: window.CustomEvent,
    matchMedia: () => ({ matches: false }),
  })
  Object.defineProperty(document, 'defaultView', { value: win })
  let host = document.querySelector('aside')!
  let side = sidecar(host)
  let platform = 'https://yaks.app'
  operatorCorner({
    host,
    side,
    api: location.pathname,
    pane: host.querySelector('div')!,
    tab: host.querySelector('button')!,
    ask: platform + '/ada/operator?app=recipes',
    context: () => ({ page: location.href, title: 'Recipes' }),
  }, { warm: () => Promise.resolve(), take: () => Promise.resolve(null) })
  let views: {
    open: boolean
    page: { page: string }
    entity?: { eid: string; title: string }
  }[] = []
  let source = {
    postMessage: (m: typeof views[number], to: string) =>
      to == platform && views.push(m),
  }
  Object.defineProperty(host.querySelector('iframe')!, 'contentWindow', {
    value: source,
  })
  let ready = (origin: string) =>
    win.dispatchEvent(Object.assign(new Event('message'), {
      source,
      origin,
      data: { name: PANEL_MESSAGE, type: 'ready', operator: 'Elihu' },
    }))
  return {
    ask: document.querySelector('button')!,
    side,
    ready,
    views,
    document,
    location,
    platform,
  }
}

let corner = app()
test('an app menu opens the chat and passes its entity only once, even when the frame is loading', () => {
  let { ask, side, ready, views, document, location, platform } = corner
  ask.click()
  equal(side.state().open, CHAT)
  ready(location.origin)
  equal(views, [])
  ready(platform)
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

test('an app entity reference preserves the id and keeps draft separators out', () => {
  let id = crypto.randomUUID()
  equal(entityReference(id, ' Soup '), { id, text: 'Soup', entity: true })
  equal(entityReference('soup:reply:other', 'Soup'), undefined)
  equal(entityReference(id, {}), undefined)
})
