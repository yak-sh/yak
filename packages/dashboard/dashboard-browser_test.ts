import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { parseHTML } from 'linkedom'
import { REDRAWN } from '@yaks/inbox/actions-browser'
import {
  bindDashboard,
  bindShown,
  dashboardLines,
  drawDashboard,
} from './dashboard-browser.ts'
import { VIEW as TALK_VIEW, VIEWED } from '@yaks/platform/names'
import {
  agentWork,
  dismissal,
  fixRows,
  operatorFixes,
  suggestionRows,
  suggestions,
  workRows,
} from './dashboard.ts'
import {
  dashboardOf,
  type DashboardView,
  dashboardView,
  DEFERRED,
  VIEW_ATTR,
} from './dashboard-view.ts'
import { fragment } from '@yaks/html/dom'
import { drawnRows } from './page-graph.ts'
import { graph } from './page-graph_fixture_test.ts'
import { managePath } from '@yaks/platform/routes'
import { appRepairs, listedRows, repairRows, spaceApps } from './space-apps.ts'
import { updateCards, updateRows } from './update-rows.ts'
import { updateOffers } from './offer-rows.ts'

let SPACE = 'space-ada'
let ADA = 'person-ada'
let view: DashboardView = {
  person: ADA,
  space: { eid: SPACE, slug: 'ada', title: 'Ada', operator: 'Hazel' },
  at: 'https://ada.yaks.test',
  chat: '/ada/operator',
  updates: '/ada/updates',
}

let apps = listedRows(ADA, SPACE, [
  { eid: 'r', slug: 'roster', title: 'Roster', visits: 41 },
  { eid: 'p', slug: 'packing', title: 'Packing List', visits: 58 },
  { eid: 's', slug: 'strides', title: 'Strides', visits: 90, installed: true },
  { eid: 'n', slug: 'notes', title: 'Notes' },
])
let work = workRows(ADA, SPACE, [
  {
    app: 'r',
    version: 5,
    at: '2026-11-25T10:00:00Z',
    by: 'c',
    name: 'Claude Code',
  },
  {
    app: 'r',
    version: 4,
    at: '2026-11-24T10:00:00Z',
    by: 'c',
    name: 'Claude Code',
  },
  { app: 'p', version: 1, at: '2026-11-20T10:00:00Z', by: 'y', name: 'yak' },
])
let fixes = fixRows(ADA, SPACE, [
  {
    request: 'w',
    asked: 'Add the team captain.',
    at: '2026-11-26T10:00:00Z',
    working: true,
  },
])
let offered = suggestionRows(ADA, SPACE, [
  {
    name: 'people',
    says: 'Invite family to sign in to Strides',
    app: 'strides',
    ask: 'I’d like my family to sign in to Strides.',
  },
  {
    name: 'install',
    says: 'Add Packing List to your home screen',
    app: 'packing',
    ask: 'How do I add Packing List?',
  },
])
let news = updateRows(ADA, SPACE, [
  {
    eid: 'u1',
    needs: true,
    at: '2026-11-26T08:00:00Z',
    unread: true,
    words: 'Maya asked to join Roster.',
    about: 'r',
    dismissed: false,
    choices: [{ label: 'Approve', description: 'Let her in' }],
    recommended: 'Approve',
  },
  {
    eid: 'u2',
    needs: false,
    at: '2026-11-25T08:00:00Z',
    unread: false,
    words: 'Township had 112 visitors yesterday.\n\nThat is twice its usual.',
    dismissed: false,
  },
])

// The Dashboard bound to a page graph holding the space's rows, and what it
// draws.
let bound = (standalone = false) => {
  let { document } = parseHTML(
    `<div data-view="dashboard" ${VIEW_ATTR}='${JSON.stringify(view)}'></div>`,
  )
  // linkedom's window passes what is set on it through to globalThis, so the
  // stub stands only while the Dashboard binds.
  let win = document.defaultView!
  Object.defineProperty(win, 'matchMedia', {
    value: (query: string) => ({
      matches: standalone && query == '(display-mode: standalone)',
    }),
    configurable: true,
    writable: true,
  })
  let root = document.querySelector<HTMLElement>('[data-view]')!
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  g.set(spaceApps(SPACE), apps)
  g.set(agentWork(SPACE), work)
  g.set(operatorFixes(SPACE), fixes)
  g.set(suggestions(SPACE), offered)
  g.set(updateCards(SPACE), news)
  bindDashboard(root, g)
  Reflect.deleteProperty(win, 'matchMedia')
  let texts = (sel: string) =>
    [...root.querySelectorAll(sel)].map((e) =>
      e.textContent!.replace(/\s+/g, ' ').trim()
    )
  return { root, g, texts }
}

test('a home-screen yaks.app opens each app alone in its own window', () => {
  let { root } = bound(true)
  equal(
    [...root.querySelectorAll('.Dash_App')].map((a) => a.getAttribute('href')),
    ['strides', 'packing', 'roster', 'notes'].map((app) => `/ada/app/${app}/`),
  )
})

test('the Dashboard draws its apps most opened first, what its agents did, its suggestions and its Updates', () => {
  let { root, texts } = bound()
  equal(texts('.Dash_AppName'), ['Strides', 'Packing List', 'Roster', 'Notes'])
  equal(texts('.Dash_AppSub'), ['From the gallery', '58 opens', '41 opens', ''])
  equal(
    [...root.querySelectorAll('.Dash_App')].map((a) => [
      a.getAttribute('href'),
      a.getAttribute('target'),
    ]),
    [
      ['https://ada.yaks.test/strides/', '_self'],
      ['https://ada.yaks.test/packing/', '_self'],
      ['https://ada.yaks.test/roster/', '_self'],
      ['https://ada.yaks.test/notes/', '_self'],
    ],
  )
  equal(texts('.Dash_Now'), ['Working now: “Add the team captain.”'])
  equal(texts('.Dash_Work .Rows_Name'), [
    'Claude Code updated Roster',
    'yak made Packing List',
  ])
  equal(texts('.Dash_Work .Badge'), ['×2'])
  equal(
    [...root.querySelectorAll('.Dash_Suggest a')].map((a) =>
      a.getAttribute('href')
    ),
    [
      '/ada/operator?say=I%E2%80%99d+like+my+family+to+sign+in+to+Strides.',
      '/ada/operator?say=How+do+I+add+Packing+List%3F',
    ],
  )
  equal(texts('.Dash_Updates .Rows_Name'), [
    'Maya asked to join Roster.',
    'Township had 112 visitors yesterday.',
  ])
  equal(
    [...root.querySelectorAll('[data-inbox-card] .Rows_Open')].map((a) =>
      a.getAttribute('href')
    ),
    ['/ada/updates#u-u1', '/ada/updates#u-u2'],
  )
  equal(root.querySelectorAll('[aria-label="Needs you"]').length, 1)
  equal(
    [...root.querySelectorAll('[data-inbox-action="choose"] button')].map((b) =>
      b.getAttribute('value')
    ),
    ['Approve'],
  )
  equal(texts('#dash-updates .Badge'), ['1'])
})

test('a repair updates the affected Dashboard tile without changing its link or opens', () => {
  let { g, root } = bound()
  for (let says of ['I’m fixing this.', 'Fixed.']) {
    g.set(appRepairs(SPACE), repairRows(ADA, SPACE, new Map([['r', says]])))
    let notices = [...root.querySelectorAll('.Dash_App [role=status]')]
    equal(
      notices.map((n) => [n.closest('a')?.getAttribute('href'), n.textContent]),
      [['https://ada.yaks.test/roster/', says]],
    )
    equal(notices[0].closest('a')!.textContent!.includes('41 opens'), true)
  }
})

test('each line of Recent work opens its newest release', () => {
  let { root } = bound()
  equal(
    [...root.querySelectorAll('.Dash_Work .Rows_Open')].map((a) =>
      a.getAttribute('href')
    ),
    ['/ada/versions/roster/5', '/ada/versions/packing/1'],
  )
})

test('a pressed suggestion writes its longer request in the box, which sends to the Operator', () => {
  let { root } = bound()
  let box = root.querySelector<HTMLTextAreaElement>('.Dash_AskBox')!
  let pill = root.querySelector<HTMLElement>('[data-ask]')!
  let press = new root.ownerDocument.defaultView!.Event('click', {
    bubbles: true,
    cancelable: true,
  })
  pill.dispatchEvent(press)
  equal(press.defaultPrevented, true)
  equal(box.value, 'I’d like my family to sign in to Strides.')
  let form = box.closest('form')!
  equal(
    [form.getAttribute('action'), form.getAttribute('enctype'), box.name],
    [managePath('operator', 'ada'), 'multipart/form-data', 'say'],
  )
})

test('a dismissed suggestion is written through the page graph and gone once held', () => {
  let { root, g, texts } = bound()
  let press = root.querySelector<HTMLElement>('[data-dismiss="people"]')!
  equal(press.textContent, 'Dismiss: Invite family to sign in to Strides')
  press.querySelector('svg')!.dispatchEvent(
    new root.ownerDocument.defaultView!.Event('click', { bubbles: true }),
  )
  equal(g.wrote, [[dismissal(SPACE, 'people')]])
  g.set(`.dismissSuggestion.space=${SPACE}`, [dismissal(SPACE, 'people')])
  equal(texts('.Dash_Suggest a'), ['Add Packing List to your home screen'])
})

test('a release that lands is in Recent work at once', () => {
  let { g, texts } = bound()
  g.set(agentWork(SPACE), [
    ...workRows(ADA, SPACE, [
      {
        app: 'n',
        version: 2,
        at: '2026-11-26T11:00:00Z',
        by: 's',
        name: 'Hazel',
        operator: true,
      },
    ]),
    ...work,
  ])
  equal(texts('.Dash_Work .Rows_Name')[0], 'Hazel updated Notes')
})

test('a Dashboard keeps its drawn apps while live reads open, then takes new rows', () => {
  let { document } = parseHTML(`<div ${VIEW_ATTR}='${JSON.stringify(view)}'>
    <script type="application/json" data-page-graph>${
    drawnRows(ADA, apps)
  }</script>
  </div>`)
  let root = document.querySelector<HTMLElement>(`[${VIEW_ATTR}]`)!
  drawDashboard(root, view, apps)
  let app = () => root.querySelector('.Dash_AppName')?.textContent
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  let arrived = false, redraws = 0
  root.addEventListener(REDRAWN, () => redraws++)
  bindDashboard(root, {
    mutate: g.mutate,
    watch: (line, opts) => {
      let watch = g.watch(line, opts)
      let fixes = line == operatorFixes(SPACE)
      return {
        ...watch,
        get value() {
          return watch.value
        },
        get ready() {
          return opts?.remote === false || arrived && !fixes
        },
        get refused() {
          return arrived && fixes ? 'Unavailable' : undefined
        },
      }
    },
  })
  equal([app(), redraws], ['Strides', 0])
  arrived = true
  g.set(spaceApps(SPACE), apps)
  equal([app(), redraws], ['Strides', 0])
  g.set(spaceApps(SPACE), apps.slice(0, 1))
  equal([app(), redraws], ['Roster', 1])
})

test('the fetched Dashboard keeps its app tiles and Ask draft as activity arrives', () => {
  let { document } = parseHTML(
    `<!doctype html><html><body><div ${DEFERRED} ${VIEW_ATTR}='${
      JSON.stringify(view)
    }'><script type="application/json" data-page-graph>${
      drawnRows(ADA, apps)
    }</script></div></body></html>`,
  )
  let root = document.querySelector<HTMLElement>(`[${VIEW_ATTR}]`)!
  root.prepend(
    fragment(document, dashboardView(view, dashboardOf(view, apps, true))),
  )
  let firstTile = root.querySelector('.Dash_App')
  let ask = root.querySelector<HTMLTextAreaElement>('.Dash_AskBox')!
  // linkedom writes textarea.value into its children, unlike a browser.
  Object.defineProperty(ask, 'value', { value: 'My draft', writable: true })
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  bindDashboard(root, g)
  equal(root.querySelector('.Dash_App'), firstTile)
  equal(root.querySelector('.Dash_Updates .Dash_None'), null)

  g.set(suggestions(SPACE), offered)
  equal(root.querySelectorAll('.Dash_Suggest a').length, 2)
  equal(root.querySelector('.Dash_App'), firstTile)
  g.set(agentWork(SPACE), work)
  equal(root.querySelectorAll('.Dash_Work .Rows_Item').length, 2)
  g.set(updateCards(SPACE), news)
  equal(root.querySelectorAll('.Dash_Updates .Rows_Name').length, 2)
  equal(root.querySelector('.Dash_AskBox'), ask)
  equal(ask.value, 'My draft')

  g.set(updateCards(SPACE), [])
  equal(root.querySelector('.Dash_Updates .Dash_None'), null)
  g.set(updateOffers(SPACE), [])
  equal(
    root.querySelector('.Dash_Updates .Dash_None')?.textContent,
    'Nothing new.',
  )
  g.set(agentWork(SPACE), [])
  equal(root.querySelector('.Dash_Work .Dash_None'), null)
  g.set(operatorFixes(SPACE), [])
  equal(root.querySelectorAll('.Dash_Work .Dash_None').length, 1)
  g.set(spaceApps(SPACE), apps.slice(0, 1))
  equal(root.querySelectorAll('.Dash_App').length, 1)
  equal(root.querySelector('.Dash_AppName')?.textContent, 'Roster')
})

test('a suggestion row from before its request was kept fills the box with its line', () => {
  let { root, g } = bound()
  g.set(suggestions(SPACE), [{
    ...offered[0],
    suggestion: {
      space: SPACE,
      rank: 0,
      name: 'people',
      says: 'Invite family',
    },
  }])
  let pill = root.querySelector<HTMLElement>('[data-ask]')!
  pill.dispatchEvent(
    new root.ownerDocument.defaultView!.Event('click', { bubbles: true }),
  )
  equal(
    root.querySelector<HTMLTextAreaElement>('.Dash_AskBox')!.value,
    'Invite family',
  )
})

// Updates shown and the Dashboard held hidden beside them, bound to a page
// graph holding the space's apps, its idle callbacks run by `idle()`.
let beside = () => {
  let { document } = parseHTML(`<html><body>
<section ${TALK_VIEW}="{}"><p>Updates</p></section>
<section ${TALK_VIEW}="{}" hidden><div data-view="dashboard" ${VIEW_ATTR}='${
    JSON.stringify(view)
  }'></div></section>
</body></html>`)
  let doc = document as unknown as Document
  let views = [...doc.querySelectorAll<HTMLElement>(`[${TALK_VIEW}]`)]
  let root = doc.querySelector<HTMLElement>('[data-view]')!
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  g.set(spaceApps(SPACE), apps)
  let waiting: (() => void)[] = []
  bindShown(root, g, (run) => waiting.push(run))
  return {
    root,
    reads: () => g.open.length,
    shown: () => {
      views[1].hidden = false
      views[1].dispatchEvent(new (doc.defaultView ?? globalThis).Event(VIEWED))
    },
    idle: () => waiting.splice(0).forEach((run) => run()),
  }
}
// Every line the Dashboard watches, its dismissals among them.
let ALL = dashboardLines(SPACE).length + 1

test('a Dashboard held hidden beside Updates is drawn once the page is idle, so it shows still', () => {
  let { root, reads, shown, idle } = beside()
  equal(reads(), 0, 'nothing is read before the page is idle')
  idle()
  equal(reads(), ALL)
  equal(root.querySelectorAll('.Dash_App').length, 4)
  shown()
  equal(reads(), ALL, 'showing it reads nothing again')
})

test('a Dashboard shown before the page is idle is read as it shows, once', () => {
  let { reads, shown, idle } = beside()
  shown()
  equal(reads(), ALL)
  idle()
  equal(reads(), ALL, 'the idle page reads nothing again')
})
