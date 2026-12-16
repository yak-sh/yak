import { equal, test } from '@yaks/testing'
import { pageImage } from './page-image.ts'

// A phone with its keyboard up: the page is laid out 375×632, and the
// person sees 375×330 of it, 302px down.
let phone = () => {
  let asked: Record<string, unknown> = {}
  let doc = {
    body: {},
    documentElement: { clientWidth: 375, clientHeight: 632 },
    defaultView: {
      innerWidth: 375,
      innerHeight: 330,
      scrollX: 0,
      scrollY: 302,
      devicePixelRatio: 3,
      visualViewport: { pageLeft: 0, pageTop: 302 },
    },
  } as unknown as Document
  let jpeg = new Blob([new Uint8Array([255, 216, 255, 217])], {
    type: 'image/jpeg',
  })
  let render = ((_: HTMLElement, options: Record<string, unknown>) => {
    asked = options
    return Promise.resolve({
      toBlob: (done: (b: Blob) => void) => done(jpeg),
    })
  }) as unknown as Parameters<typeof pageImage>[1]
  return { doc, render, asked: () => asked }
}

test('a phone with its keyboard up is drawn as laid out, and pictured as seen', async () => {
  let { doc, render, asked } = phone()
  equal((await pageImage(doc, render))?.type, 'image/jpeg')
  let { x, y, width, height, windowWidth, windowHeight } = asked()
  equal({ x, y, width, height, windowWidth, windowHeight }, {
    x: 0,
    y: 302,
    width: 375,
    height: 330,
    windowWidth: 375,
    windowHeight: 632,
  })
})
