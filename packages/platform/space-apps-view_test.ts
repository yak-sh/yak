import { equal, test } from '@yaks/testing'
import { apps, appsAt, NAMES, names, page } from './space-apps_fixture_test.ts'

let search = (at: HTMLElement) =>
  at.ownerDocument.querySelector('header form[role=search]')

test('both short and long lists can be searched and ordered, newest change first', () => {
  equal(!!search(page(appsAt(), apps(2))), true)
  let long = page(appsAt(), apps(10))
  equal(!!search(long), true)
  equal(names(long), [...NAMES].reverse())
  equal(
    [...long.querySelectorAll('h2')].map((t) => t.textContent),
    ['10 apps', 'Connect your agent'],
  )
})

test('what the address asked for, the page answers sifted', () => {
  let [kite, plane, jam] = apps(3)
  let q = 'Flight log'
  let asked = page(appsAt({ sift: { q, sort: 'name' } }), [
    { ...kite, title: 'Kite flight', slug: 'kite-log' },
    { ...plane, title: 'Plane log', slug: 'plane-flight' },
    { ...jam, title: 'Jam log' },
  ])
  equal(names(asked), ['Kite flight', 'Plane log'])
  equal(
    search(asked)?.querySelector('input[name=q]')?.getAttribute('value'),
    q,
  )
  equal(!!asked.querySelector('option[value=name][selected]'), true)
  let none = page(appsAt({ sift: { q: 'zebra', sort: '' } }), apps(10))
  equal(names(none), [])
  equal(
    none.textContent!.includes('No app name or address matches the search.'),
    true,
  )
})

test('an app changed by someone else says who, by the name its row carries', () => {
  let [mine, theirs] = apps(2)
  let at = page(appsAt(), [mine, {
    ...theirs,
    deployed: { at: '2026-11-20T00:00:00Z', by: 'grace', name: 'Grace' },
  }])
  // Newest change first: Grace's deploy, then Ada's own app.
  let meta = [...at.querySelectorAll('#apps > li .Rows_Meta')].map((m) =>
    m.textContent!
  )
  equal(meta.map((m) => m.includes(' by ')), [true, false])
  equal(meta[0].includes('by Grace'), true)
})

test('the connect card shows while no agent is connected, and neither way until that is known', () => {
  let card = (agents?: number) =>
    page(appsAt(), apps(1), agents).querySelector('[data-disconnected]')!
  equal(card(0).hasAttribute('hidden'), false)
  equal(card(2).hasAttribute('hidden'), true)
  equal(card().hasAttribute('hidden'), true)
  equal(card().hasAttribute('data-unsettled'), true)
})

test('with no app, the page says how to make the first, as an agent is connected or not', () => {
  let shown = (agents: number) =>
    [
      ...page(appsAt(), [], agents).querySelectorAll(
        '.Empty :is([data-connected], [data-disconnected]):not([hidden])',
      ),
    ].map((d) =>
      d.textContent!.includes('Ask your agent to make your first app.')
    )
  equal(shown(1), [true])
  equal(shown(0), [false])
})
