import { client } from '@yaks/client'
import { loadVocab } from '@yaks/vocab'
import { equal, test } from '@yaks/testing'
import { type Browsing, CHOOSING, PAGE, start } from '@yaks/ui/navigate'
import { DOMParser, parseHTML } from 'linkedom'
import { bindSidebar, sidebar } from './sidebar-browser.ts'
import { sidebarScript } from './sidebar.ts'
import { docs } from './vocab.ts'

// Every answer carries the old selection and width, including the copy
// held for a return visit.
let apps = `<html><head><script data-navigate src="/nav.js"></script></head>
<body><aside data-sidebar="dana"><form data-side data-show="Expand" data-hide="Collapse">
<input name="sidebar" value="collapsed"><button aria-expanded="true">Menu</button>
</form><nav class="SideNav">
<a class="SideNav_Link SideNav_Link-on" aria-current="page" href="/apps">Apps</a>
<a class="SideNav_Link" href="/people">People</a>
</nav></aside><main>Apps</main></body></html>`
let seen = (doc: Document) => [
  doc.querySelector('[aria-current=page]')?.textContent,
  !!doc.querySelector('.Sidebar-rail .SideNav-rail'),
  !!doc.querySelector('[data-folding]'),
]

test("a pending choice survives a late answer, a held page and a new document's first paint", async () => {
  let { document: doc, window } = parseHTML(apps)
  let clientGraph = client(loadVocab(docs), [], {
    vault: false,
    wireVault: false,
  })
  let saved = new Map<string, string>()
  let localStorage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  }
  let location = new URL('https://example.org/apps')
  let view = Object.create(window, {
    localStorage: { value: localStorage },
    location: { value: location },
  })
  Object.defineProperty(doc, 'defaultView', { value: view })
  let stop = bindSidebar(doc, () => clientGraph, () => Promise.resolve(true))
  let people = Promise.withResolvers<Response>()
  let html = () =>
    new Response(apps, { headers: { 'content-type': 'text/html' } })
  let go = start({
    document: doc,
    location,
    DOMParser,
    addEventListener: doc.addEventListener.bind(doc),
    scrollTo() {},
    fetch: (url: string) =>
      url.endsWith('/people') ? people.promise : Promise.resolve(html()),
  } as unknown as Browsing, {
    read: () => ({ path: location.pathname, state: null }),
    write: ({ path }) => {
      location.href = new URL(path, location).href
    },
    listen: () => () => {},
    back() {},
    forward() {},
  })
  let paints: ReturnType<typeof seen>[] = []
  doc.addEventListener(PAGE, () => paints.push(seen(doc)))
  let visit = (path: string) => go(new URL(path, location))
  try {
    let first = visit('/people')
    equal(seen(doc), ['People', false, false])
    await visit('/apps')
    people.resolve(html())
    await first
    equal(seen(doc), ['Apps', false, false])
    doc.querySelector('form')!.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    )
    await visit('/people')
    equal(sidebar(clientGraph, 'dana')?.current, '/people')
    equal(seen(doc), ['People', true, false])
    await visit('/apps')
    equal(seen(doc), ['Apps', true, false])
    equal(
      paints.slice(1).every(([, collapsed, folding]) => collapsed && !folding),
      true,
    )
    let next = parseHTML(apps).document
    next.documentElement.setAttribute('data-kept-shell', '')
    new Function('document', 'window', 'location', sidebarScript())(
      next,
      view,
      new URL('/people', location),
    )
    equal(seen(next), ['People', true, false])
  } finally {
    stop()
    clientGraph.close()
  }
})

test('a group opens with the page it holds, and keeps the fold its toggle left', () => {
  let { document: doc, window } = parseHTML(
    `<html><body><aside data-sidebar="dana"><nav class="SideNav">
<a class="SideNav_Link" href="/home">Home</a>
<div class="SideNav_Group"><a class="SideNav_Link" href="/apps">Manage</a>
<button class="SideNav_Toggle" aria-expanded="false"></button>
<div class="SideNav_Tree" hidden><a class="SideNav_Link" href="/apps">Apps</a>
<a class="SideNav_Link" href="/people">People</a></div></div>
</nav></aside></body></html>`,
  )
  let graph = client(loadVocab(docs), [], { vault: false, wireVault: false })
  let saved = new Map<string, string>()
  let location = new URL('https://example.org/people')
  Object.defineProperty(doc, 'defaultView', {
    value: Object.create(window, {
      localStorage: {
        value: {
          getItem: (key: string) => saved.get(key) ?? null,
          setItem: (key: string, value: string) => saved.set(key, value),
        },
      },
      location: { value: location },
    }),
  })
  let shown = () => [
    !doc.querySelector('.SideNav_Tree')!.hasAttribute('hidden'),
    doc.querySelector('.SideNav_Toggle')!.getAttribute('aria-expanded'),
    doc.querySelector('[aria-current=page]')?.textContent,
    !!doc.querySelector('.SideNav_Link-within'),
  ]
  let press = () =>
    doc.querySelector('.SideNav_Toggle')!.dispatchEvent(
      new window.Event('click', { bubbles: true }),
    )
  let choose = (path: string) =>
    doc.dispatchEvent(
      new window.CustomEvent(CHOOSING, { detail: new URL(path, location) }),
    )
  let stop = bindSidebar(doc, () => graph, () => Promise.resolve(true))
  try {
    equal(shown(), [true, 'true', 'People', true])
    press()
    equal(shown(), [false, 'false', 'People', true])
    equal(JSON.parse(saved.get('yak:sidebar:dana')!).open, false)
    choose('/home')
    equal(shown(), [false, 'false', 'Home', false])
    choose('/apps')
    equal(shown(), [true, 'true', 'Apps', true])
  } finally {
    stop()
    graph.close()
  }
})
