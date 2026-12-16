import { equal, test } from '@yaks/testing'

let code = await Deno.readTextFile(
  new URL('./public/location.js', import.meta.url),
)

// The draft's own module (@yaks/platform/framed-draft) as a page at `at`
// imports it: here one whose picture fails as a walled page's can, and whose
// outline, screen answer and controls are known. The address the script
// appends to `at` becomes a comment in its source.
let module = `
export let pageImage = () => Promise.reject(new Error('SecurityError'))
export let screenSummary = () => 'Lists: Row 6, Row 7'
export let answer = (doc, call, context) =>
  ({ id: call.id, text: JSON.stringify({ title: doc.title, context }) })
export let beneath = () =>
  [{ rect: { left: 1, top: 2, right: 3, bottom: 4 }, pin: { left: 1, top: 2, right: 3, bottom: 4 } }]
//`
let at = 'data:text/javascript,' + encodeURIComponent(module)

// A walled draft framed by `host`, which hears what it sends.
let walled = () => {
  let heard: unknown[] = []
  let host = { postMessage: (data: unknown) => heard.push(data) }
  let listeners: Record<string, ((event: unknown) => void)[]> = {}
  let page = {
    title: 'Lists',
    currentScript: { dataset: { yakAt: at } },
    querySelector: () => null,
    documentElement: {},
  }
  new Function(
    'globalThis',
    'location',
    'history',
    'addEventListener',
    'MutationObserver',
    'setTimeout',
    code,
  )(
    { parent: host, origin: 'null', document: page },
    { href: 'https://ada.yaks.app/lists/~k3f9x2ab7q1z/' },
    { pushState() {}, replaceState() {} },
    (name: string, fn: (event: unknown) => void) =>
      (listeners[name] ??= []).push(fn),
    class {
      observe() {}
    },
    // Its controls are told as soon as asked, not after the page settles.
    (run: () => void) => queueMicrotask(run),
  )
  let ask = (data: unknown) =>
    listeners.message.forEach((fn) =>
      fn({ source: host, origin: 'null', data })
    )
  return { heard, ask }
}

// Until the draft has said `count` things: its module loads first.
let settled = async (heard: unknown[], count: number) => {
  for (let i = 0; i < 100 && heard.length < count; i++) {
    await new Promise((done) => setTimeout(done, 1))
  }
}

test('a walled draft sends its outline when its picture fails, answers screen calls on its own page, and says where its controls stand', async () => {
  let { heard, ask } = walled()
  ask({ 'yak-picture': 'p1' })
  ask({
    'yak-screen': 's1',
    call: { id: 'c1', tool: 'screen_read', args: {} },
    context: { page: 'https://ada.yaks.app/lists/~k3f9x2ab7q1z/' },
  })
  await settled(heard, 4)
  let said = (key: string) =>
    heard.filter((m) => (m as Record<string, unknown>)[key] !== undefined)
  equal(said('yak-picture'), [{
    'yak-picture': 'p1',
    image: null,
    summary: 'Lists: Row 6, Row 7',
  }])
  equal(said('yak-screen'), [{
    'yak-screen': 's1',
    answer: {
      id: 'c1',
      text: JSON.stringify({
        title: 'Lists',
        context: { page: 'https://ada.yaks.app/lists/~k3f9x2ab7q1z/' },
      }),
    },
  }])
  equal(said('yak-beneath'), [{
    'yak-beneath': [{
      rect: { left: 1, top: 2, right: 3, bottom: 4 },
      pin: { left: 1, top: 2, right: 3, bottom: 4 },
    }],
  }])
})
