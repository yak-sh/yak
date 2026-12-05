// Where a phone's panel stands in what is seen of the app's page.
import { equal, test } from '@yaks/testing'
import { sheetAt } from './operator-corner.ts'
import { pageContext, pictured } from './operator-panel.ts'
import { viewportOf } from './operator-page-context.ts'

let seen = (height: number, offsetTop = 0, scale = 1) =>
  sheetAt(
    { width: 400, height, offsetTop, offsetLeft: 0, scale },
    { width: 400 },
  )

test('a phone sheet stands on the foot of what is seen, above a keyboard', () => {
  equal(seen(800)?.['--operator-top'], '120px')
  equal(seen(800)?.['--operator-height'], '680px')
  // The keyboard takes the lower half and the page scrolled to the field.
  equal(seen(400, 300)?.['--operator-top'], '360px')
  equal(seen(400, 300)?.['--operator-height'], '340px')
})

test('a page zoomed out sizes the sheet in screen pixels; zoomed in, none', () => {
  equal(seen(800, 0, .5)?.['--operator-height'], '340px')
  equal(seen(800, 0, .5)?.['--operator-scale'], '2')
  equal(seen(800, 0, 2), null)
})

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
