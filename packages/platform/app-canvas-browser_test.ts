// The app beside the chat drawn again from the page graph as its rows move:
// what it is made of filling in, the person's pick kept until a newer stage
// is reached, and a rename made elsewhere.
import { equal, test } from '@yaks/testing'
import { bindCanvas } from './app-canvas-browser.ts'
import { graph } from './page-graph_fixture_test.ts'
import {
  lines,
  made,
  page,
  RECIPES,
  released,
  settled,
  view,
} from './app-canvas_fixture_test.ts'
import { appMaking, type Making, makingRow } from './app-canvas.ts'
import { appRows, sideApps } from './side-rows.ts'
import type { MarkedApp } from './routes.ts'
import { settingsRow, spaceSettings } from './space-pages.ts'
import { settings } from './space-pages_fixture_test.ts'
import { LIVE_TAB } from './space-switch.ts'

let bound = (app: MarkedApp = RECIPES, making?: Making, tab?: string) => {
  let root = page({ ...view(app), tab })
  let g = graph((rows) =>
    Promise.resolve(rows.map(({ entity }) => ({
      entity,
      appDraftActed: { said: 'Released v2.' },
    })))
  )
  for (let [line, held] of lines([app], making)) g.set(line, held)
  bindCanvas(root, g)
  settled(root)
  let making_ = (next: Making) =>
    g.set(appMaking(app.eid), [makingRow('ada-person', app.eid, next)])
  let renamed = (next: MarkedApp) =>
    g.set(sideApps('plum-space'), appRows('ada-person', 'plum-space', [next]))
  let on = (name: string) =>
    [...root.querySelectorAll<HTMLInputElement>(`[name=${name}]`)]
      .find((i) => i.checked)?.value
  let stage = () => on('made')
  // The person's pick, which unchecks the rest as a browser does.
  let pick = (id: string) => {
    for (let i of root.querySelectorAll<HTMLInputElement>('[name=made]')) {
      i.checked = i.value == id
    }
  }
  let names = (part: string) =>
    [...root.querySelectorAll(`[data-part=${part}] .Rows_Name`)].map((e) =>
      e.textContent
    )
  return {
    root,
    making: making_,
    renamed,
    stage,
    on,
    pick,
    names,
    wrote: g.wrote,
    settings: (home: string) =>
      g.set(spaceSettings('plum-space'), [
        settingsRow('plum-space', settings({ home })),
      ]),
  }
}

test('opening the released app shows it before and after a draft arrives', () => {
  let canvas = bound(released(), undefined, LIVE_TAB)
  let live = canvas.root.querySelector('[data-frame=live]')
  equal(live?.getAttribute('src'), 'https://plum.yaks.app/recipes/')
  canvas.making(made([], 'https://plum.yaks.app/recipes/~abcdefabcdef/'))
  settled(canvas.root)
  equal(canvas.root.querySelector('[data-frame=live]') === live, true)
  equal(canvas.on('preview'), 'live')
  equal(
    canvas.root.querySelector('[data-open]')?.getAttribute('href'),
    'https://plum.yaks.app/recipes/',
  )
})

test('the Operator app view has no front-page control for the space owner', () => {
  let c = bound()
  let button = () => c.root.querySelector('[data-front-page]')
  c.settings('')
  equal(button(), null)
  c.settings(RECIPES.slug)
  equal(button(), null)
})

test('releasing from Drafts sends the named draft and keeps the list open when it updates', async () => {
  let draft = crypto.randomUUID()
  let current = {
    ...made(),
    drafts: [{
      eid: draft,
      writers: ['Ana'],
      paths: ['index.html'],
      edited: null,
      behind: true,
      crossed: [],
    }],
  }
  let { root, pick, making, stage, wrote } = bound(released(), current)
  pick('drafts')
  let message = 'Release Ana’s changes to the homepage.'
  root.querySelector<HTMLTextAreaElement>('[data-release-message]')!.value =
    message
  root.querySelector<HTMLButtonElement>('[data-draft-act=release]')!.click()
  equal(wrote[0][0].appDraftAct, {
    app: RECIPES.eid,
    draft,
    act: 'release',
    message,
  })
  await Promise.resolve()
  making({ ...current, drafts: [] })
  equal(stage(), 'drafts')
  equal(root.querySelector('[data-draft-status]')?.textContent, 'Released v2.')
  equal(
    root.querySelector('[data-part=drafts] .Empty')?.textContent,
    'No open drafts.',
  )
})

test('what an app is made of fills in as the page graph brings it, and the stage is no longer busy', () => {
  let c = bound()
  equal(c.root.querySelector('.Talk_Stage')?.getAttribute('aria-busy'), 'true')
  c.making(made(['Recipe']))
  equal(c.names('keeps'), ['Recipe'])
  equal(c.root.querySelector('.Talk_Stage')?.hasAttribute('aria-busy'), false)
})

test("the person's pick stays as the Operator works, until a newer stage is reached", () => {
  let c = bound(RECIPES, made(['Recipe']))
  c.pick('does')
  c.making(made(['Recipe', 'Meal']))
  equal([c.stage(), c.names('keeps')], ['does', ['Recipe', 'Meal']])
  let draft = 'https://plum.yaks.app/recipes/~abcdefabcdef/'
  c.making(made(['Recipe', 'Meal'], draft))
  equal(c.stage(), 'preview')
  equal(c.root.querySelector('iframe')?.getAttribute('src'), draft)
})

test('renamed or released elsewhere, the app redraws without a reload', () => {
  let c = bound(RECIPES, made(['Recipe']))
  c.renamed(released({ ...RECIPES, title: 'Family recipes' }))
  equal(
    c.root.querySelector('.Identity_Text b')?.textContent,
    'Family recipes',
  )
  equal(c.stage(), 'preview')
  equal(
    c.root.querySelector('[data-frame=live]')?.getAttribute('src'),
    'https://plum.yaks.app/recipes/',
  )
})

test('a draft arriving beside a live app leaves the live app loaded', () => {
  let c = bound(released(), made(['Recipe']))
  let live = c.root.querySelector('[data-frame=live]')
  c.making(made(['Recipe'], 'https://plum.yaks.app/recipes/~abcdefabcdef/'))
  equal(c.root.querySelector('[data-frame=live]') === live, true)
  equal(
    [...c.root.querySelectorAll('iframe')].map((f) => f.dataset.frame),
    ['draft', 'live'],
  )
})

test('a page shown from Commands brings Preview and its frame forward', () => {
  let c = bound(released(), {
    ...made(['Recipe'], 'https://plum.yaks.app/recipes/~abcdefabcdef/'),
    pages: [{ path: 'index.html', title: 'Recipes' }],
  })
  c.pick('does')
  c.root.querySelector<HTMLElement>('[data-shows]')!.click()
  equal(c.stage(), 'preview')
  equal(c.on('preview'), 'draft')
})

test('drawn again as the Operator works, its frames stay loaded and keep where their page went, and Open goes there', () => {
  let draft = 'https://plum.yaks.app/recipes/~abcdefabcdef/'
  let c = bound(released(), made(['Notice'], draft))
  let frame = c.root.querySelector<HTMLIFrameElement>('[data-frame=draft]')!
  let went = draft + 'notices?q=tea#today'
  frame.dataset.at = went
  c.making(made(['Notice', 'Meal'], draft))
  equal(c.names('keeps'), ['Notice', 'Meal'])
  equal(c.root.querySelector('[data-frame=draft]') === frame, true)
  equal(frame.dataset.at, went)
  equal(c.root.querySelector('[data-open]')?.getAttribute('href'), went)
})
