// A list's filter and orders (./Refine.ts) on a server's page, over rows the
// page holds (./refine-page.ts).
import { test } from '@yaks/testing'
import { equal } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { type RefineView } from './Refine.ts'
import { narrow, refinedTo, rowOf } from './refine-page.ts'
import { meeting } from './refine-rows.ts'
import { asked, conditionsOf, offers, searching } from './refining.ts'

let view: RefineView = {
  list: 'apps',
  label: 'Filter apps',
  items: 'li',
  orders: [
    { key: 'newest', label: 'Newest', by: '-created.at' },
    { key: 'name', label: 'Name', by: 'doc.title' },
  ],
}
let rows = [
  ['Pear', 'public', '2026-12-01T00:00:00Z'],
  ['Apple', 'private', '2026-12-03T00:00:00Z'],
  ['Fig', 'public', '2026-12-02T00:00:00Z'],
].map(([title, access, at]) => ({
  entity: { eid: title },
  doc: { title },
  app: { access },
  created: { at },
}))
let page = () => {
  let { document } = parseHTML('<main><ul></ul></main>')
  for (let { entity, ...row } of rows) {
    let li = document.createElement('li')
    li.dataset.row = JSON.stringify(row)
    li.textContent = entity.eid
    document.querySelector('ul')!.append(li)
  }
  let root = document.querySelector('main')! as unknown as HTMLElement
  return {
    root,
    shown: () =>
      [...root.querySelectorAll<HTMLElement>('li')].filter((li) => !li.hidden)
        .map((li) => li.textContent),
  }
}

test('rows on a page are ordered, narrowed by conditions and searched by words', () => {
  let { root, shown } = page()
  narrow(root, view, {})
  equal(shown(), ['Apple', 'Fig', 'Pear'])
  narrow(root, view, { q: '.app.access=public', sort: 'name' })
  equal(shown(), ['Fig', 'Pear'])
  equal(narrow(root, view, { q: '.app.access=public pea' }).status, '')
  equal(shown(), ['Pear'])
  equal(narrow(root, view, { q: 'zebra' }).status, 'No matches.')
  narrow(root, view, {})
  equal(shown(), ['Apple', 'Fig', 'Pear'])
})

test('a table row is read by its headings', () => {
  let { document } = parseHTML(
    '<table><thead><tr><th>Space</th><th>This month</th></tr></thead>' +
      '<tbody><tr><td>ada</td><td>$1,200.50</td></tr></tbody></table>',
  )
  let names = {}
  let row = rowOf(document.querySelector('tbody tr')! as never, names)
  let other = { entity: { eid: '' } }
  equal(
    conditionsOf([row, other], names).some((c) => /^[.!]row$/.test(c.q)),
    false,
  )
  equal(row.row, { space: 'ada', this_month: 1200.5 })
  equal(meeting('.row.this_month>1000', [row]).length, 1)
})

test('an address keeps the choice, and leaves out the first order and the old page', () => {
  let to = refinedTo(
    new URL('https://a.test/admin/apps?tests=1&after=x&q=old'),
    view,
    { q: '.app.access=public a&b', sort: 'name' },
  )
  equal(Object.fromEntries(to.searchParams), {
    tests: '1',
    q: '.app.access=public a&b',
    sort: 'name',
  })
  equal(
    refinedTo(to, view, { sort: 'newest' }).search,
    '?tests=1',
  )
})

test('words keep their punctuation, and typing offers conditions', () => {
  for (let words of ['ann/notes', 'ana@x.com', "it's", '"field notes"']) {
    equal(asked(searching(words)!), {
      conditions: [],
      words: searching(words)!,
    })
  }
  // No words add no term, which would match nothing.
  equal(searching(' '), '')
  let mixed = [...rows, { entity: { eid: 'x' }, published: {} }]
  let marks = conditionsOf(mixed).map((c) => c.q)
  equal(marks.includes('.published'), true)
  equal(marks.includes('.doc') || marks.includes('.app'), false)
  let suggested = conditionsOf(rows)
  let said = (text: string, chosen: string[] = []) =>
    offers(text, suggested, rows, chosen).map((o) => o.value)
  equal(said('pub'), ['.app.access=public'])
  equal(said('pub', ['.app.access=public']), [])
  equal(said('.app.access=pr').includes('.app.access=private'), true)
  equal(offers('.app.acc', suggested, rows)[0].more != null, true)
})
