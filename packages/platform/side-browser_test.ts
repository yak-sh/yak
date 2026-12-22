import { clock, equal, test } from '@yaks/testing'
import { createElement as h } from 'react'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { client } from '@yaks/client'
import { tips } from '@yaks/ui/parts'
import { PAGE, SHOWN } from '@yaks/ui/navigate'
import { ITEM, WANTED } from '@yaks/ux/context-menu'
import { bindSidebar, chooseSideLink, sidebar } from '@yaks/ux/sidebar-browser'
import { docs } from '@yaks/ux/vocab'
import type { Bundle } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { pair } from '../sync/testing.ts'
import { bindSide, drawSide } from './side-browser.ts'
import { acrossBadge, section } from '@yaks/dashboard/places'
import { sideParts, type SideView } from './side-parts.ts'
import {
  appRows,
  type Picked,
  SIDE_SPACES,
  sideApps,
  sideWords,
  spaceRows,
} from './side-rows.ts'
import { spacePagesWords } from './space-pages.ts'
import {
  UPDATE_WAITING,
  waitingBundle,
  waitingWords,
} from './update-waiting.ts'

let ADA = 'person-ada'
let space = (slug: string, more: Partial<Picked> = {}) => ({
  eid: `space-${slug}`,
  slug,
  title: slug.toUpperCase(),
  owner: true,
  own: slug == 'ada',
  operator: 'Otto',
  ...more,
})
let ada = space('ada')
let club = space('club', { owner: false })
let app = (slug: string, title = slug) => ({
  eid: `app-${slug}`,
  slug,
  title,
  source: null,
})

let talk: SideView = {
  person: ADA,
  here: ada,
  talk: { space: ada.eid, open: 'new', all: false, at: 'https://ada.yaks.app' },
}

// The side as the server draws it before any rows are in the page graph:
// the selector, the space's apps, nothing across spaces.
let drawn = (view: SideView, spaces: Picked[], apps = [app('notes')]) => {
  let parts = sideParts(view, spaces, apps)
  let html = renderToString(
    h(
      'nav',
      {
        class: 'Sidebar',
        'data-sidebar': view.person,
        'data-side-view': JSON.stringify(view),
      },
      parts.personal ? section(parts.personal, false) : null,
      h(
        'div',
        { class: 'Sidebar_Space' },
        h('div', { class: 'Sidebar_Whose' }, parts.picker),
        parts.apps ? section(parts.apps, false) : null,
      ),
    ),
  )
  return parseHTML(`<html><body>${html}</body></html>`).document
    .querySelector<HTMLElement>('nav')!
}

let rows = (
  spaces: (Picked & { eid: string })[],
  apps: ReturnType<typeof app>[],
  waiting?: Record<string, number>,
) => ({
  spaces: spaceRows(ADA, spaces),
  apps: appRows(ADA, ada.eid, apps),
  waiting: waiting &&
    Object.entries(waiting).map(([slug, count]) =>
      waitingBundle(ADA, { space: `space-${slug}`, slug, count })
    ),
})

let said = (root: Element) => ({
  apps: [
    ...root.querySelectorAll('[data-side-part="side-apps"] a .SideNav_Label'),
  ]
    .map((l) => l.textContent),
  spaces: [
    ...root.querySelectorAll(
      '.Sidebar_Whose :is(.Select_Value, [data-space-choice] .Identity_Name)',
    ),
  ]
    .map((n) => n.textContent),
  across: !!root.querySelector('[data-side-part="side-personal"]'),
  badges: Object.fromEntries(
    [...root.querySelectorAll<HTMLElement>('[data-across]')]
      .filter((b) => !b.hasAttribute('hidden'))
      .map((b) => [b.dataset.across || 'all', b.textContent]),
  ),
})

test('a collapsed side names existing and new app icons on hover and keyboard focus', async () => {
  let root = drawn(talk, [ada])
  let doc = root.ownerDocument
  let { Event } = doc.defaultView!
  let time = clock()
  tips(doc, time)
  let choice = { collapsed: true, current: '' }
  drawSide(root, talk, rows([ada], [app('notes', 'Notes')]), choice)
  let current = root.querySelector('.SideNav-rail a')!
  let tip = () => doc.querySelector('[role=tooltip]')?.textContent
  current.querySelector('img')!.dispatchEvent(
    Object.assign(new Event('pointerover', { bubbles: true }), {
      pointerType: 'mouse',
    }),
  )
  await time.advance(300)
  equal(tip(), 'Notes')
  current.dispatchEvent(
    Object.assign(new Event('pointerout', { bubbles: true }), {
      pointerType: 'mouse',
    }),
  )
  drawSide(
    root,
    talk,
    rows([ada], [app('notes'), app('lists', 'Lists')]),
    choice,
  )
  let added = root.querySelector('.SideNav-rail a[data-key="lists"]')!
  added.dispatchEvent(new Event('focusin', { bubbles: true }))
  await time.advance(0)
  equal(tip(), 'Lists')
  equal(added.querySelector('.SideNav_Label')?.textContent, 'Lists')
})

test('the side draws the apps its rows hold: one made, one renamed, one gone', () => {
  let view = { ...talk, talk: { ...talk.talk!, app: 'notes' } }
  let root = drawn(view, [ada])
  let link = root.querySelector('[data-side-part="side-apps"] a')
  drawSide(root, view, rows([ada], [app('notes', 'Notes'), app('lists')]))
  equal(said(root).apps, ['Notes', 'lists'])
  equal(root.querySelector('.SideNav_Link-on[aria-current="page"]'), link)
  equal(link?.textContent, 'Notes')
  drawSide(root, talk, rows([ada], [app('lists')]))
  equal(said(root).apps, ['lists'])
  drawSide(root, talk, rows([ada], []))
  equal(
    root.querySelector('.Sidebar_None')?.textContent,
    'None yet. Ask Otto to make one.',
  )
})

test('an app list refresh keeps the link chosen since the server drew the page', () => {
  let view = { ...talk, talk: { ...talk.talk!, app: 'notes' } }
  let apps = [app('notes'), app('lists')]
  let root = drawn(view, [ada], apps)
  let graph = client(loadVocab(docs), [], { vault: false, wireVault: false })
  let stop = bindSidebar(root.ownerDocument, () => graph)
  let lit = () =>
    root.querySelector('[aria-current=page]')?.getAttribute('data-key')
  equal(lit(), 'notes')
  let link = root.querySelector('[data-key=lists]')!
  chooseSideLink(root.ownerDocument, link.getAttribute('href')!)
  equal(lit(), 'lists')
  drawSide(root, view, rows([ada], apps), sidebar(graph, view.person))
  equal(lit(), 'lists')
  stop()
  graph.close()
})

test('a second space puts Updates across spaces in, and its leaving takes it out', () => {
  let root = drawn(talk, [ada])
  drawSide(root, talk, rows([ada, club], [], { ada: 2, club: 1 }))
  equal(said(root), {
    apps: [],
    spaces: ['ADA', 'ADA', 'CLUB'],
    across: true,
    badges: { all: '3', ada: '2', club: '1' },
  })
  equal(
    root.firstElementChild?.getAttribute('data-side-part'),
    'side-personal',
  )
  drawSide(root, talk, rows([ada], []))
  equal(said(root).across, false)
  equal(said(root).spaces, ['ADA', 'ADA'])
})

test('the space’s Updates and the Menu count from the same rows as All updates, on any view', () => {
  let root = drawn(talk, [ada, club])
  // As the page draws them: the space's Updates with its lists' one row
  // waiting, and the phone's Menu.
  let page = parseHTML(renderToString(h(
    'div',
    null,
    h('a', { id: 'updates' }, acrossBadge({ slug: 'ada', plus: 1 })),
    h('a', { id: 'menu' }, acrossBadge({})),
  ))).document
  root.append(...page.querySelectorAll('a'))
  let shown = () =>
    ['updates', 'menu'].map((id) => {
      let badge = root.querySelector<HTMLElement>(`#${id} [data-across]`)!
      return badge.hidden ? null : badge.textContent
    })
  equal(shown(), [null, null], 'hidden until the page graph says')
  drawSide(root, talk, { waiting: rows([], [], { ada: 2, club: 1 }).waiting })
  equal(shown(), ['3', '3'], 'before the spaces answer too')
  drawSide(root, talk, rows([ada, club], [], { ada: 0, club: 4 }))
  equal(shown(), ['1', '4'])
  equal(said(root).badges, { all: '4', club: '4', ada: '1' })
})

test('a selector held open stays open as its badges change', () => {
  let root = drawn(talk, [ada, club])
  let menu = root.querySelector('details')!
  let panel = menu.querySelector('[popover]')!
  menu.setAttribute('open', '')
  panel.setAttribute('style', 'left: 6px')
  drawSide(root, talk, rows([ada, club], [], { ada: 1 }))
  equal(root.querySelector('details'), menu)
  equal(menu.hasAttribute('open'), true)
  equal(menu.querySelector('[popover]'), panel)
  equal(panel.getAttribute('style'), 'left: 6px')
  equal(said(root).badges, { all: '1', ada: '1' })
})

test('space links follow an app or Updates shown in place before the watches answer', () => {
  let root = drawn(talk, [ada, club])
  let doc = root.ownerDocument
  let stop = bindSide(doc, () => ({
    watch: (query) => ({
      query,
      value: [],
      ready: false,
      status: 'loading',
      offline: false,
      subscribe: () => () => {},
      close: () => {},
    }),
  }))
  let link = root.querySelector('[data-space-choice="club"]')!
  try {
    for (
      let [from, to] of [
        ['/ada/operator', '/club/operator'],
        ['/ada/operator?app=notes', '/club/operator?app=notes&switch-from=ada'],
        ['/ada/updates', '/club/updates'],
        ['/ada', '/club'],
      ]
    ) {
      doc.dispatchEvent(
        new doc.defaultView!.CustomEvent(SHOWN, {
          detail: { url: `https://yaks.app${from}` },
        }),
      )
      equal(link.getAttribute('href'), to)
    }
  } finally {
    stop()
  }
})

test('an app’s menu is not drawn with the side, but as its link wants it', () => {
  let root = drawn(talk, [ada], [app('notes', 'Notes'), app('lists')])
  let doc = root.ownerDocument
  equal(root.querySelector('[role=menu]'), null)
  let stop = bindSide(doc, () => ({
    watch: (query) => ({
      query,
      value: [],
      ready: false,
      status: 'loading',
      offline: false,
      subscribe: () => () => {},
      close: () => {},
    }),
  }))
  try {
    let link = root.querySelector<HTMLElement>('[data-side-app]')!
    let id = link.getAttribute(ITEM)!
    link.dispatchEvent(
      new doc.defaultView!.CustomEvent(WANTED, { bubbles: true, detail: id }),
    )
    let menu = doc.getElementById(id)!
    equal(menu.getAttribute('aria-label'), 'Notes')
    equal(
      [...menu.querySelectorAll('[role=menuitem]')].map((i) => [
        i.textContent,
        i.getAttribute('href') ?? i.getAttribute('data-link') ??
          i.getAttribute('data-share'),
      ]),
      [
        ['Open', 'https://ada.yaks.app/notes/'],
        ['Edit', link.getAttribute('href')],
        ['Share', 'https://ada.yaks.app/notes/'],
        ['Copy link', 'https://ada.yaks.app/notes/'],
      ],
    )
  } finally {
    stop()
  }
})

test('the sidebar keeps its badge DOM until the count watch answers again', async () => {
  let root = drawn(talk, [ada, club])
  let doc = root.ownerDocument
  let time = clock()
  let socket = pair().client
  let graph = client(
    loadVocab([sideWords, spacePagesWords, waitingWords]),
    [],
    {
      url: 'http://page.test',
      connect: () => socket,
      timer: (fn, ms) => void time.after(ms, fn),
      time: time.now,
      vault: false,
      wireVault: false,
    },
  )
  let stop = bindSide(doc, () => graph)
  let mutations = 0
  let observer = new doc.defaultView!.MutationObserver((records) => {
    mutations += records.length
  })
  let changes = () => mutations + observer.takeRecords().length
  let unchanged = () => {
    equal(changes(), 0)
    equal(said(root).badges, { all: '3', ada: '2', club: '1' })
  }
  let answer = (query: string, bundles: Bundle[]) => {
    let asked = (socket.sent as { subscribe?: string; id?: string }[])
      .find((m) => m.subscribe == query)!
    socket.emit('message', JSON.stringify({ id: asked.id, bundles }))
  }
  let initial = rows([ada, club], [app('notes')], { ada: 2, club: 1 })
  let side = () => {
    answer(SIDE_SPACES, initial.spaces)
    answer(sideApps(ada.eid), initial.apps)
  }
  try {
    socket.emit('open')
    side()
    answer(UPDATE_WAITING, initial.waiting!)
    observer.observe(root, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    })
    for (let counts of [{ ada: 2, club: 1 }, { ada: 4, club: 1 }]) {
      socket.close()
      unchanged()
      socket = pair().client
      await time.advance(500)
      socket.emit('open')
      side()
      unchanged()
      answer(UPDATE_WAITING, rows([ada, club], [], counts).waiting!)
      if (counts.ada == 2) unchanged()
    }
    equal(said(root).badges, { all: '5', ada: '4', club: '1' })
    equal(changes(), 2) // Ada and the All Updates total update once each.
    answer(UPDATE_WAITING, rows([ada, club], [], { ada: 0, club: 0 }).waiting!)
    equal(said(root).badges, {})
  } finally {
    observer.disconnect()
    stop()
    graph.close()
  }
})

test('a swap shows the side its page came with, and draws it from the rows after that frame', () => {
  let doc = drawn(talk, [ada]).ownerDocument
  let answered = rows([ada], [app('notes'), app('todo')])
  let values: Record<string, Bundle[]> = {
    [SIDE_SPACES]: answered.spaces,
    [sideApps(ada.eid)]: answered.apps,
  }
  let stop = bindSide(doc, () => ({
    watch: (query) => ({
      query,
      value: values[query] ?? [],
      ready: query in values,
      status: query in values ? 'live' : 'loading',
      offline: false,
      subscribe: () => () => {},
      close: () => {},
    }),
  }))
  // A window of its own that draws frames when told: linkedom's is the
  // process's global, whose timers every other test keeps.
  let frames: (() => void)[] = []
  let later = (then: () => void) => void frames.push(then)
  let { Event } = doc.defaultView!
  Object.defineProperty(doc, 'defaultView', {
    value: { requestAnimationFrame: later, setTimeout: later },
  })
  let side = () => doc.querySelector('nav')!
  try {
    equal(said(side()).apps, ['notes', 'todo'])
    side().replaceWith(drawn(talk, [ada]))
    doc.dispatchEvent(new Event(PAGE))
    equal(said(side()).apps, ['notes'])
    while (frames.length) frames.shift()!()
    equal(said(side()).apps, ['notes', 'todo'])
  } finally {
    stop()
  }
})

test('what has not answered stays as the server drew it', () => {
  let root = drawn(talk, [ada, club])
  let before = root.outerHTML
  drawSide(root, talk, { apps: rows([ada], []).apps })
  equal(root.outerHTML, before)
  drawSide(root, talk, { spaces: rows([ada, club], []).spaces })
  equal(said(root).apps, ['notes'])
  equal(said(root).badges, {})
})

test('the counts the page was drawn with stand until the page graph says them', () => {
  let view = { ...talk, counts: { ada: 2, club: 1 } }
  let root = drawn(view, [ada, club])
  let counted = { all: '3', ada: '2', club: '1' }
  equal(said(root).badges, counted)
  drawSide(root, view, rows([ada, club], []))
  equal(said(root).badges, counted, 'the spaces alone keep them')
  drawSide(root, view, rows([ada, club], [], { ada: 0, club: 4 }))
  equal(said(root).badges, { all: '4', club: '4' })
})

test('the selector leads each space to the setting open', () => {
  let desk: SideView = {
    ...talk,
    talk: { ...talk.talk!, here: '/manage/ada/people' },
  }
  let root = drawn(desk, [ada])
  drawSide(root, desk, rows([ada, club], []))
  equal(
    [...root.querySelectorAll('.Sidebar_Whose a[href]')]
      .map((a) => a.getAttribute('href')),
    [
      '/manage/ada/people',
      '/manage/club/operator',
      '/manage/account/space',
      'https://ada.yaks.app/',
    ],
  )
})

test('rows of another space’s apps are not this side’s', () => {
  let root = drawn(talk, [ada])
  let theirs: Bundle[] = appRows(ADA, club.eid, [app('dues')])
  drawSide(root, talk, { spaces: rows([ada], []).spaces, apps: theirs })
  equal(said(root).apps, [])
})
