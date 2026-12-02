import { clock, equal, test } from '@yaks/testing'
import { type Route, router } from './router.ts'

let browser = (path: string) => {
  let win = new EventTarget()
  let doc = new EventTarget()
  let time = clock()
  let writes = 0
  let entries = [{
    url: 'https://ice.yaks.test' + path,
    state: null as unknown,
  }]
  let index = 0
  let location = {
    get href() {
      return entries[index].url
    },
  }
  Object.assign(doc, {
    baseURI: 'https://ice.yaks.test/cookbook/',
    getElementById: () => null,
  })
  let entry = (state: unknown, url: string | URL) => ({
    url: new URL(url, location.href).href,
    state: structuredClone(state),
  })
  let history = {
    get state() {
      return entries[index].state
    },
    scrollRestoration: 'auto',
    replaceState(state: unknown, _: string, to: string | URL) {
      writes++
      entries[index] = entry(state, to)
    },
    pushState(state: unknown, _: string, to: string | URL) {
      entries.splice(index + 1, entries.length, entry(state, to))
      index++
    },
  }
  let surface = {
    scrollTop: 0,
    scrollLeft: 0,
    scrollTo({ top = 0, left = 0 }: ScrollToOptions) {
      surface.scrollTop = top
      surface.scrollLeft = left
    },
  }
  let window = Object.assign(win, {
    history,
    location,
    document: doc,
    scrollTo: surface.scrollTo,
    get scrollX() {
      return surface.scrollLeft
    },
    get scrollY() {
      return surface.scrollTop
    },
  })
  let last: Route | undefined
  let draw = (route: Route) => {
    last = route
    surface.scrollTo({})
  }
  return {
    location,
    options: {
      window: window as unknown as Window,
      scroll: () => surface,
      clock: time,
    },
    time,
    writes: () => writes,
    draw,
    route: () => last,
    length: () => entries.length,
    scroll: (top: number) => surface.scrollTo({ top }),
    y: () => surface.scrollTop,
    leave: () => win.dispatchEvent(new Event('pagehide')),
    traversed(delta: number) {
      index += delta
      win.dispatchEvent(new Event('popstate'))
      win.dispatchEvent(new Event('hashchange'))
    },
  }
}

test('Back and Forward redraw the view and restore each entry’s scroll', () => {
  let b = browser('/cookbook/')
  let app = router(b.options)
  app.start(b.draw)
  b.scroll(500)
  app.go('photos')
  equal([b.route()?.path, b.y()], ['photos', 0])
  b.scroll(240)
  app.go('photos')
  equal([b.y(), b.length()], [240, 2])
  app.go('recipe/lemon?servings=4')
  b.scroll(130)
  b.traversed(-1)
  equal([b.route()?.path, b.y()], ['photos', 240])
  b.traversed(-1)
  equal([b.route()?.path, b.y()], ['', 500])
  b.traversed(1)
  b.traversed(1)
  equal([b.route()?.path, b.route()?.search.get('servings'), b.y()], [
    'recipe/lemon',
    '4',
    130,
  ])
})

test('Old view fragments become deep paths under the preview mount', () => {
  let b = browser('/cookbook/~draft/?preview=1#photos?album=holiday')
  let app = router({
    ...b.options,
    base: '/cookbook/~draft/',
    legacy: (fragment) => fragment.startsWith('photos?') ? fragment : undefined,
  })
  let first = app.current()
  equal([first?.path, first?.search.toString(), first?.hash], [
    'photos',
    'album=holiday&preview=1',
    '',
  ])
  equal(
    b.location.href,
    'https://ice.yaks.test/cookbook/~draft/?preview=1#photos?album=holiday',
  )
  app.start(b.draw)
  equal(
    b.location.href,
    'https://ice.yaks.test/cookbook/~draft/photos?album=holiday&preview=1',
  )
  equal([app.href('notes'), b.route()?.path, b.length()], [
    '/cookbook/~draft/notes',
    'photos',
    1,
  ])
  app.go('notes#section')
  equal([b.route()?.path, b.route()?.hash], ['notes', '#section'])
  equal([app.current()?.path, app.current()?.hash], ['notes', '#section'])
})

test('Scroll restoration waits for an asynchronous view', async () => {
  let b = browser('/cookbook/photos')
  let app = router(b.options)
  let finish: (() => void) | undefined
  let stop = app.start(b.draw)
  b.scroll(480)
  b.leave()
  stop()
  router(b.options).start((route) =>
    new Promise<void>((done) => {
      finish = () => {
        b.draw(route)
        done()
      }
    })
  )
  finish?.()
  await Promise.resolve()
  equal([b.route()?.path, b.y()], ['photos', 480])
})

test('legacy page filenames become clean routes under the app mount', () => {
  let b = browser('/cookbook/news.html?lang=es#lead')
  let app = router(b.options)
  app.start(b.draw)
  equal(new URL(b.location.href).pathname, '/cookbook/news')
  equal(b.route()?.hash, '#lead')
  equal(app.href('news.html?lang=es#lead'), '/cookbook/news?lang=es#lead')
  app.go('docs/index.html')
  equal(b.route()?.path, 'docs/')
})

test('Rapid replacements draw every year and write the final year within the history budget', async () => {
  let b = browser('/cookbook/tree?year=1700')
  let app = router(b.options)
  app.start(b.draw)
  b.scroll(320)
  for (let year = 1701; year <= 1901; year++) {
    app.go(`tree?year=${year}`, { replace: true })
    if (year % 50 == 0) {
      equal([b.route()?.search.get('year'), b.y()], [String(year), 320])
      await b.time.advance(100)
    }
  }
  equal([b.route()?.search.get('year'), app.current()?.search.get('year')], [
    '1901',
    '1901',
  ])
  b.route()?.search.set('year', '0')
  app.current()?.search.set('year', '0')
  await b.time.advance(300)
  equal(new URL(b.location.href).searchParams.get('year'), '1901')
  equal([b.length(), b.writes() < 100], [1, true])
})

test('Back leaves the pending year on its own entry and Forward restores it', async () => {
  let b = browser('/cookbook/')
  let app = router(b.options)
  app.start(b.draw)
  app.go('tree?year=1900')
  app.go('tree?year=1910', { replace: true })
  b.scroll(320)
  app.go('tree?year=1920', { replace: true })
  b.traversed(-1)
  await b.time.advance(300)
  equal([b.route()?.path, new URL(b.location.href).pathname], [
    '',
    '/cookbook/',
  ])
  b.traversed(1)
  await b.time.advance(300)
  equal(
    [b.route()?.search.get('year'), new URL(b.location.href).search, b.y()],
    [
      '1920',
      '?year=1920',
      320,
    ],
  )
})

test('Pushing another view and leaving the page both persist a pending address', () => {
  let b = browser('/cookbook/tree?year=1900')
  let app = router(b.options)
  let stop = app.start(b.draw)
  app.go('tree?year=1910', { replace: true })
  app.go('photos')
  b.traversed(-1)
  equal(new URL(b.location.href).search, '?year=1910')
  app.go('tree?year=1920', { replace: true })
  b.scroll(380)
  b.leave()
  equal(new URL(b.location.href).search, '?year=1920')
  stop()
  router(b.options).start(b.draw)
  equal([b.route()?.search.get('year'), b.y()], ['1920', 380])
})
