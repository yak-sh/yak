// What the Operator's chat on an app's page tells its frame of the page.
import { equal, test } from '@yaks/testing'
import { pageContext, pictured } from './operator-panel.ts'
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
