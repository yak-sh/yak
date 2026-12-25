import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import { equal, ok, test, throws } from '@yaks/testing'
import { pageUpdates } from '../../packages/serving/release-page.js'
import { reloadState } from '../../packages/serving/release-state.js'
import { tick } from './page-release_fixture.ts'

let resolve = createRequire(
  new URL('../../packages/serving/package.json', import.meta.url),
).resolve
let idiomorph = await Deno.readTextFile(
  resolve('idiomorph/dist/idiomorph.min.js'),
)
let at = new URL('https://ada.yaks.app/cookbook/')
let page = (version: number, text: string, css = 'one', script = '') =>
  `<!doctype html><html lang="en"><head>
   <base href="${at.href}">
   <script data-yak-at="/cookbook/" data-yak-version="${version}"></script>
   <link rel="stylesheet" href="api/assets/${css}/style.css">
   ${script}
   </head><body><h1 data-copy="title">${text}</h1>
   <label>Note <textarea id="note">Suggested note</textarea></label>
   <dialog id="info"><input id="detail"></dialog>
   </body></html>`

// A browser's fetch: a redirect is a network error unless asked for by hand.
let served = (revised: string | Response | Error, init: RequestInit) => {
  if (revised instanceof Error) throw revised
  if (typeof revised == 'string') {
    return new Response(revised, { headers: { 'content-type': 'text/html' } })
  }
  if (!revised.headers.has('location')) return revised
  if (init.redirect == 'error') throw new TypeError('Failed to fetch')
  return {
    type: 'opaqueredirect',
    status: 0,
    ok: false,
    headers: new Headers(),
  }
}

let fixture = (initial: string, revised: string | Response | Error) => {
  let { window: win } = new JSDOM(initial, {
    url: at.href,
    runScripts: 'outside-only',
  })
  let doc = win.document
  let morph = (win.eval(idiomorph + '\nIdiomorph') as {
    morph: Parameters<typeof pageUpdates>[3]
  }).morph
  let fetches = 0
  let world = {
    document: doc,
    DOMParser: win.DOMParser,
    location: win.location,
    fetch: (_url: string, init: RequestInit) => {
      fetches++
      return Promise.try(served, revised, init)
    },
    addEventListener: win.addEventListener.bind(win),
    sessionStorage: win.sessionStorage,
    scrollX: 0,
    scrollY: 0,
  }
  return {
    doc,
    world,
    changes: pageUpdates(
      world,
      at,
      '',
      morph,
    ),
    fetches: () => fetches,
  }
}

test('a changed stylesheet waits for load, then swaps without redrawing form or copy', async () => {
  let imported = (client: string) =>
    `<script type="importmap">{"imports":{
      "/cookbook/api/assets/${crypto.randomUUID()}/api/":"/cookbook/api/",
      "/cookbook/api/client.js":"/cookbook/api/client.${client}.js"
    }}</script>`
  let { doc, changes } = fixture(
    page(1, 'Before', 'one', imported('1'.repeat(10))),
    page(2, 'After', 'two', imported('2'.repeat(10))),
  )
  let note = doc.querySelector('textarea')!
  note.value = 'My draft'
  let pending = changes({ version: 2, styles: true, scripts: [] })
  await tick()
  let [was, next] = doc.querySelectorAll('link')
  ok(was.href.endsWith('/one/style.css'))
  ok(next.href.endsWith('/two/style.css'))
  equal(next.media, 'not all')
  next.dispatchEvent(new doc.defaultView!.Event('load'))
  equal(await pending, true)
  ok(!was.isConnected)
  equal(next.media, '')
  equal(note.value, 'My draft')
  equal(doc.querySelector('h1')!.textContent, 'Before')
})

test('an updated page morphs copy and preserves an open dialog, typed fields, focus and selection', async () => {
  let { doc, changes } = fixture(page(1, 'Before'), page(2, 'After'))
  let note = doc.querySelector('textarea')!
  let dialog = doc.querySelector('dialog')!
  let detail = doc.querySelector('input')!
  note.value = 'My draft'
  detail.value = 'In the dialog'
  dialog.open = true
  detail.focus()
  detail.setSelectionRange(2, 5)
  equal(await changes({ version: 2, styles: false, scripts: [] }), true)
  equal(doc.querySelector('h1')!.textContent, 'After')
  equal(doc.querySelector('textarea'), note)
  equal(note.value, 'My draft')
  equal(dialog.open, true)
  equal(doc.activeElement, detail)
  equal([detail.value, detail.selectionStart, detail.selectionEnd], [
    'In the dialog',
    2,
    5,
  ])
})

test('an updated page keeps the corner and the edit mode a person has open', async () => {
  let { doc, changes } = fixture(page(1, 'Before'), page(2, 'After'))
  let corner = doc.createElement('yaks-corner')
  corner.setAttribute('data-yak-preserve', '')
  doc.documentElement.append(corner)
  doc.documentElement.setAttribute('data-yak-editing', '')
  equal(await changes({ version: 2, styles: false, scripts: [] }), true)
  equal(doc.querySelector('h1')!.textContent, 'After')
  equal(doc.querySelector('yaks-corner'), corner)
  ok(doc.documentElement.hasAttribute('data-yak-editing'))
})

test('an updated page leaves the words of an unsaved draft showing', async () => {
  let { doc, changes } = fixture(page(1, 'Before'), page(2, 'After'))
  let title = doc.querySelector('h1')!
  title.textContent = 'My draft'
  title.setAttribute('data-yak-changed', '')
  equal(await changes({ version: 2, styles: false, scripts: [] }), true)
  equal(title.textContent, 'My draft')
  ok(title.hasAttribute('data-yak-changed'))
})

test('changing a script file or an inline script leaves live markup and code alone', async () => {
  let { doc, changes, fetches } = fixture(
    page(1, 'Before', 'one', '<script>let text = "before"</script>'),
    page(2, 'After', 'one', '<script>let text = "after"</script>'),
  )
  equal(
    await changes({ version: 2, styles: false, scripts: ['main.js'] }),
    false,
  )
  equal(fetches(), 0)
  equal(await changes({ version: 2, styles: false, scripts: [] }), false)
  equal(doc.querySelector('h1')!.textContent, 'Before')
})

test('a release that cannot fetch all of the new page retries without changing the open page', async () => {
  let brokenBody = new Response(
    new ReadableStream({
      pull: (body) => body.error(new TypeError('Load failed')),
    }),
    { headers: { 'content-type': 'text/html' } },
  )
  for (let answer of [new TypeError('Load failed'), brokenBody]) {
    let { doc, changes } = fixture(page(1, 'Before'), answer)
    let note = doc.querySelector('textarea')!
    note.value = 'My draft'
    equal(await changes({ version: 2, styles: false, scripts: [] }), 'retry')
    equal(doc.querySelector('h1')!.textContent, 'Before')
    equal(note.value, 'My draft')
  }
})

test('a server failure fetching the updated page is still an error', async () => {
  let { changes } = fixture(
    page(1, 'Before'),
    new Response('', { status: 503 }),
  )
  await throws(
    () => changes({ version: 2, styles: false, scripts: [] }),
    'Updated page answered HTTP 503',
  )
})

test('a page whose address now redirects asks for a reload instead of failing', async () => {
  let { doc, changes } = fixture(page(1, 'Before'), Response.redirect(at, 308))
  equal(await changes({ version: 2, styles: false, scripts: [] }), false)
  equal(doc.querySelector('h1')!.textContent, 'Before')
})

test('the tab restores its draft after a requested reload', () => {
  let first = fixture(page(1, 'Before'), '')
  let second = fixture(page(2, 'After'), '')
  second.world.sessionStorage = first.world.sessionStorage
  let note = first.doc.querySelector('textarea')!
  note.value = 'My draft'
  note.focus()
  note.setSelectionRange(2, 4)
  ok(reloadState(first.world, at)())
  reloadState(second.world, at)
  second.doc.defaultView!.dispatchEvent(
    new second.doc.defaultView!.Event('load'),
  )
  let next = second.doc.querySelector('textarea')!
  equal([next.value, next.selectionStart, next.selectionEnd], [
    'My draft',
    2,
    4,
  ])
  equal(second.doc.activeElement, next)
})

test('a module opted in on both pages loads from the new release exactly once', async () => {
  let moduleTag = (sha: string) =>
    `<script type="module" data-yak-hot src="api/assets/${sha}/main.js"></script>`
  let { doc, changes } = fixture(
    page(1, 'Before', 'one', moduleTag('one')),
    page(2, 'After', 'one', moduleTag('two')),
  )
  let pending = changes({ version: 2, styles: false, scripts: ['main.js'] })
  await tick()
  let next = doc.querySelector<HTMLScriptElement>(
    'script[src*="/two/main.js"]',
  )!
  ok(next)
  next.dispatchEvent(new doc.defaultView!.Event('load'))
  equal(await pending, true)
  equal(doc.querySelectorAll('script[src]').length, 1)
})

test('a draft for a missing field survives until that field returns', () => {
  let original = fixture(page(1, 'Before'), '')
  let withoutField = fixture(
    page(2, 'Between').replace(/<textarea.*?<\/textarea>/, ''),
    '',
  )
  let restored = fixture(page(3, 'After'), '')
  let storage = original.world.sessionStorage
  original.doc.querySelector('textarea')!.value = 'My draft'
  ok(reloadState(original.world, at)())
  for (let page of [withoutField, restored]) {
    page.world.sessionStorage = storage
    reloadState(page.world, at)
    page.doc.defaultView!.dispatchEvent(new page.doc.defaultView!.Event('load'))
  }
  equal(restored.doc.querySelector('textarea')!.value, 'My draft')
})
