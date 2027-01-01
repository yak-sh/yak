import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { offerRows } from './space-pages.ts'
import { settingsMenu } from './space-pages-view.ts'
import {
  domain,
  held,
  page,
  settings,
  spaceView,
} from './space-pages_fixture_test.ts'

let value = (at: HTMLElement, name: string) =>
  at.querySelector<HTMLInputElement>(`[name=${name}]`)?.getAttribute('value')
let says = (at: HTMLElement, selector: string) =>
  at.querySelector(selector)?.textContent?.trim()
let apps = [
  { eid: 'a1', slug: 'notes', title: 'Notes' },
  { eid: 'a2', slug: 'shop', title: '' },
]

test('Settings change only the space: its name, address, what it opens, and Delete', () => {
  let at = page(
    spaceView(),
    held({ s: settings({ home: 'shop' }), apps }),
  )
  let form = at.querySelector('[name=space]')!.closest('form')!
  equal(form.getAttribute('data-save'), '/manage/ada/settings')
  equal([value(at, 'title'), value(at, 'space')], ['Ada', 'ada'])
  equal(at.querySelector('[name=name]'), null)
  equal(
    [...at.querySelectorAll('[name=home] option')].map((o) => [
      o.getAttribute('value'),
      o.textContent,
      o.hasAttribute('selected'),
    ]),
    [['', 'Space dashboard (no app)', false], ['notes', 'Notes', false], [
      'shop',
      'shop',
      true,
    ]],
  )
  equal(at.querySelectorAll('input[type=checkbox]').length, 0)
  let menu = parseHTML(
    `<html><body>${
      renderToString(settingsMenu('ada', 'yaks.app'))
    }</body></html>`,
  ).document
  equal(
    menu.querySelector('[role=menuitem]')?.getAttribute('href'),
    'https://yaks.app/space/ada/delete',
  )
})

test('Settings say what the apps show, and offer Remove logo only with a logo', () => {
  let free = page(spaceView(), held({ s: settings({ paying: false }) }))
  let badge = 'show the Made with yaks.app badge'
  equal(free.textContent!.includes(badge), true)
  equal(free.querySelector('[data-unlogo]'), null)
  let paid = page(
    spaceView(),
    held({ s: settings({ byline: true, badge: false, logo: '/logo.png' }) }),
  )
  equal(paid.textContent!.includes('Website by yaks.app'), true)
  equal(paid.textContent!.includes(badge), false)
  equal(!!paid.querySelector('[data-unlogo]'), true)
})

test('face recognition shows only once it is on, with Turn off', () => {
  equal(page().textContent!.includes('Face recognition'), false)
  let on = page(spaceView(), held({ s: settings({ faceRecognition: true }) }))
  equal(!!on.querySelector('[data-faces-off]'), true)
})

test('a space with no apps offers the dashboard', () => {
  equal(
    says(page(), '[name=home] option[selected]'),
    'Space dashboard (no app)',
  )
})

test('Domains lists the space’s domains with their actions, and buying only on a plan that includes it', () => {
  let rows = held({
    apps,
    domains: [domain({ destination: 'a1' }), domain({ name: 'b.test' })],
  })
  let at = page(spaceView('domains'), rows)
  equal(
    [...at.querySelectorAll('[data-owned-domain]')].map((d) => d.id),
    ['ada.test', 'b.test'],
  )
  equal(
    at.querySelector<HTMLSelectElement>('#ada\\.test [name=destination]')
      ?.querySelector('[selected]')?.getAttribute('value'),
    'a1',
  )
  let free = page(
    spaceView('domains'),
    held({ s: settings({ included: false }) }),
  )
  equal(
    free.textContent!.includes('Plus plan'),
    true,
  )
})

test('a search says it is searching, then draws what the registrar offered', () => {
  let view = spaceView('domains')
  let searching = page(view, { ...held(), query: 'oak' })
  equal(says(searching, '[data-search-status]'), 'Searching…')
  let offered = offerRows('oak', [
    {
      name: 'oak.test',
      first: '$10',
      renewal: '$12',
      cents: 1000,
      renews: 1200,
    },
    { name: 'oak.com', unavailable: 'Taken.' },
  ])
  let found = page(view, { ...held(), query: 'oak', offers: offered })
  equal(says(found, '[data-search-status]'), '1 domain available.')
  equal(
    [...found.querySelectorAll('[data-domain-buy] [name=domain]')].map((i) =>
      i.getAttribute('value')
    ),
    ['oak.test'],
  )
  let down = page(view, {
    ...held(),
    query: 'oak',
    offers: offerRows('oak', [], 'Domain search is unavailable.'),
  })
  equal(says(down, '.Notice-negative'), 'Domain search is unavailable.')
})

test('what a press on a domain came to is said where it was pressed', () => {
  let at = page(spaceView('domains'), {
    ...held({ domains: [domain()] }),
    notes: {
      'point:ada.test': { words: 'Saved.' },
      'transfer:ada.test': { words: 'No space oak.', refused: true },
    },
  })
  let said = ['target', 'transfer'].map((form) => {
    let note = at.querySelector(
      `[data-domain-${form}] [data-domain-message]:not([hidden])`,
    )!
    return [note.textContent, note.classList.contains('Notice-negative')]
  })
  equal(said, [['Saved.', false], ['No space oak.', true]])
})
