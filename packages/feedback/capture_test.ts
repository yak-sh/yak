import { clock, equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { camera, capture } from './capture.ts'
import { pageImage } from './page-image.ts'

let crumbs = [{ category: 'press', message: 'Save' }]
let jpeg = new Blob([new Uint8Array([255, 216, 255, 218, 255, 217])], {
  type: 'image/jpeg',
})
let page = {
  // Its files are its own host's, whatever origin its `<base>` names.
  baseURI: 'https://elsewhere.example/',
  location: {
    href: 'https://example.org/list/~secret/items?code=private',
    pathname: '/list/~secret/items',
    search: '?code=private',
  },
  defaultView: { [Symbol.for('yaks.report-context')]: () => crumbs },
} as unknown as Document

test('feedback previews a JPEG with the trail as it stood when the pane opened', async () => {
  let requested = ''
  let shot = await capture(page, '/list/', (url) => {
    requested = url
    return Promise.resolve({
      pageImage: () => Promise.resolve(jpeg),
    })
  })
  equal(requested, 'https://example.org/list/api/_operator-page-image.js')
  equal(shot, {
    trail: ['press: Save', 'page: /list/~token/items'],
    screenshot: 'data:image/jpeg;base64,/9j/2v/Z',
  })
})

test('a page that cannot be drawn still shares its trail', async () => {
  let requested = ''
  let shot = await capture(page, '', (url) => {
    requested = url
    return Promise.resolve({ pageImage: () => Promise.resolve(null) })
  })
  equal(requested, 'https://example.org/_operator-page-image.js')
  equal(shot, { trail: ['press: Save', 'page: /list/~token/items'] })
})

test('a stalled painter releases the waiting message', async () => {
  let time = clock()
  let pending = camera(page, '', () => new Promise(() => {}), time).take()
  await time.advance(3000)
  equal(await pending, null)
})

let { document } = parseHTML(`<html><body>
  <p>Ready</p><input value="secret"><textarea>unposted</textarea>
  <div data-private></div><div data-sensitive></div>
  <span contenteditable></span><iframe></iframe><yaks-sidecar></yaks-sidecar>
  <aside class="Sidecar"></aside>
</body></html>`)
Object.defineProperty(document, 'defaultView', {
  value: {
    innerWidth: 390,
    innerHeight: 844,
    scrollX: 0,
    scrollY: 800,
    getComputedStyle: (el: HTMLElement) => el.style,
  },
})

test('only the visible viewport is painted, excluding private content and controls', async () => {
  let shown: string[] = []
  let viewport: unknown[] = []
  let canvas = document.createElement('canvas')
  canvas.toBlob = (done) => done(jpeg)
  let snapshot = await pageImage(document, (body, options) => {
    let { x, y, width, height, ignoreElements } = options!
    viewport = [x, y, width, height]
    shown = [...body.children].filter((el) => !ignoreElements!(el)).map((el) =>
      el.localName
    )
    return Promise.resolve(canvas)
  })
  equal(snapshot?.size, jpeg.size)
  equal(viewport, [0, 800, 390, 844])
  equal(shown, ['p'])
})

let copy = parseHTML(`<html><body>
  <details><summary>Watching</summary>Hidden <p>report</p></details>
  <details open><summary>Activity</summary>Finished</details>
  <div popover>Note</div><div popover style="display:none">Closed</div>
</body></html>`).document

test('a captured view retains open popovers and the visible parts of disclosures', async () => {
  let shown: string[] = []
  let canvas = document.createElement('canvas')
  canvas.toBlob = (done) => done(jpeg)
  await pageImage(document, (_, options) => {
    for (let layer of copy.querySelectorAll<HTMLElement>('[popover]')) {
      if (options!.ignoreElements!(layer)) layer.remove()
      layer.showPopover = () => shown.push(layer.textContent!)
    }
    options!.onclone?.(copy, copy.body)
    return Promise.resolve(canvas)
  })
  equal(shown, ['Note'])
  equal([...copy.querySelectorAll('details')].map((d) => d.textContent), [
    'Watching',
    'ActivityFinished',
  ])
})
