import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { bindApps } from './space-apps-browser.ts'
import { brokenApps, type Listed } from './space-apps.ts'
import { AGENTS } from './agents.ts'
import { graph } from './page-graph_fixture_test.ts'
import {
  apps,
  appsAt,
  broke,
  lines,
  NAMES,
  names,
  page,
  SPACE,
} from './space-apps_fixture_test.ts'

// The Apps page bound to a page graph holding `listed` and the rest, at an
// address a search and an order are kept in.
let bound = (
  listed: Listed[],
  ...rest: Parameters<typeof lines> extends [unknown, ...infer R] ? R : never
) => {
  let root = page(appsAt(), listed, ...rest)
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  let held = lines(listed, ...rest)
  for (let [line, rows] of held) g.set(line, rows)
  let set = (...next: Parameters<typeof lines>) => {
    for (let [line, rows] of lines(...next)) g.set(line, rows)
  }
  let location = new URL('https://yaks.app/manage/ada/apps')
  let history = {
    state: null,
    replaceState: (_s: unknown, _t: string, to: URL) =>
      location.href = String(to),
  }
  bindApps(root, g, { location, history } as never)
  let ask = (name: string, value: string) => {
    let field = root.querySelector<HTMLInputElement>(`[name=${name}]`)!
    // linkedom's select has no value to set; a browser's does.
    Object.defineProperty(field, 'value', {
      value,
      configurable: true,
      writable: true,
    })
    field.dispatchEvent(
      new root.ownerDocument.defaultView!.Event('input', {
        bubbles: true,
      }),
    )
  }
  return { root, g, set, location, ask }
}

test('an app made, renamed or trashed elsewhere redraws the list without a reload', () => {
  let [kite, ark] = apps(2)
  let { root, set } = bound([kite])
  equal(names(root), ['Kite'])
  set([{ ...kite, title: 'Kites' }, ark])
  equal(names(root), ['Kites', 'Ark'])
  equal(root.querySelector('h2:not(:first-child)'), null)
  set([ark])
  equal(names(root), ['Ark'])
})

test('the app row and its Open and Edit data actions stay in this tab', () => {
  let { root } = bound(apps(1))
  let at = 'https://ada.yaks.app/kite'
  let opening = (href: string) =>
    [...root.querySelectorAll(`a[href="${href}"]`)].map((a) =>
      a.getAttribute('target')
    )
  equal(opening(`${at}/`), ['_self', '_self'])
  equal(opening(`${at}/_web/data`), ['_self'])
  equal(
    root.querySelector('.Rows_Open')?.getAttribute('data-warm'),
    `${at}/_web/warm`,
  )
})

test('a break heard of shows its badge and what broke, and goes once fixed', () => {
  let listed = apps(2)
  let { root, set } = bound(listed)
  equal(root.querySelector('.Badge'), null)
  set(listed, { a0: [broke('kite is not a function')] })
  equal(root.querySelector('.Badge')?.textContent, '1 error')
  equal(
    root.querySelector('#fix-kite')!.textContent!.includes(
      'kite is not a function',
    ),
    true,
  )
  set(listed, {})
  equal(root.querySelector('#fix-kite'), null)
})

test('the connect card settles once the agents are known', () => {
  let { root, set } = bound(apps(1))
  let card = () => root.querySelector('[data-disconnected]')!
  equal(card().hasAttribute('data-unsettled'), true)
  set(apps(1), {}, 0)
  equal(
    [card().hasAttribute('hidden'), card().hasAttribute('data-unsettled')],
    [false, false],
  )
  set(apps(1), {}, 1)
  equal(card().hasAttribute('hidden'), true)
})

test('a long list narrows as a person types and orders as they pick, and the address keeps it', () => {
  let { root, ask, location } = bound(apps(10))
  ask('q', 'e')
  equal(names(root), ['Elm', 'Gem', 'Dew', 'Bee', 'Kite'])
  equal(location.searchParams.get('q'), 'e')
  ask('sort', 'name')
  equal(names(root), ['Bee', 'Dew', 'Elm', 'Gem', 'Kite'])
  equal(location.searchParams.get('sort'), 'name')
  ask('q', '')
  ask('sort', 'changed')
  equal(names(root), [...NAMES].reverse())
  equal(location.search, '')
})

test('the copy buttons show once the script that works them is here', () => {
  let { root } = bound([], {}, 1)
  let go = root.querySelector<HTMLElement>('.Copy_Go')!
  equal(go.hidden, false)
})

test('until the apps are in, the page stays as the server drew it', () => {
  let root = page(appsAt(), apps(2))
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  bindApps(root, g)
  g.set(brokenApps(SPACE), [])
  g.set(AGENTS, [])
  equal(names(root), ['Ark', 'Kite'])
})

test('late watches update the painted apps in place, including a new release and its menu', () => {
  let [kite, ark] = apps(2)
  let snapshot = { a1: [broke('missing a page')] }
  let view = appsAt()
  let root = page(view, [kite, ark], snapshot, 0)
  let rows = () => [...root.querySelectorAll('#apps > li')]
  let [first, second] = rows()
  let menu = second.querySelector('[aria-label="More for Kite"]')
  equal(!!menu, true)
  let g = graph((b: Bundle[]) => Promise.resolve(b))
  let stop = bindApps(root, g)
  let at = '2026-12-11T00:00:00Z'
  g.set(
    ...lines([
      { ...kite, deployed: { at, by: 'agent', name: 'Grace' } },
      ark,
    ])[0],
  )
  equal(names(root), ['Ark', 'Kite'])
  equal(rows()[0] === first && rows()[1] === second, true)
  equal(second.querySelector('time')!.getAttribute('datetime'), at)
  equal(first.querySelector('.Badge')?.textContent, '1 error')
  equal(
    root.querySelector('[data-disconnected]')!.hasAttribute('hidden'),
    false,
  )
  g.set(...lines([kite, ark], { a0: [broke('new error')] })[1])
  equal(first.querySelector('.Badge'), null)
  equal(second.querySelector('.Badge')?.textContent, '1 error')
  equal(second.querySelector('[aria-label="More for Kite"]') === menu, true)
  stop()
  equal(g.open, [])
})

test('sorting uses the latest changes and the search stays usable as apps leave', () => {
  let listed = apps(10)
  let { root, ask, set } = bound(listed)
  let latest = {
    ...listed[0],
    deployed: { at: '2026-12-11T00:00:00Z', by: null },
  }
  set([latest, ...listed.slice(1)])
  equal(names(root), [...NAMES].reverse())
  ask('sort', 'name')
  equal(names(root), NAMES.toSorted())
  ask('sort', 'changed')
  equal(names(root)[0], latest.title)
  ask('q', 'Elm')
  set(listed.slice(0, 8))
  equal(names(root), [])
  ask('q', '')
  equal(names(root), NAMES.slice(0, 8).reverse())
})
