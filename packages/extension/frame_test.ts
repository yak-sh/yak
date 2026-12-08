import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { glance } from './frame.ts'

let win = (selected = '') => ({
  innerWidth: 400,
  innerHeight: 800,
  scrollX: 0,
  scrollY: 120.4,
  getSelection: () => ({ toString: () => selected }) as Selection,
})

test('a page says its title, selection, size and first headings', () => {
  let { document } = parseHTML(
    '<html><head><title> Soup  </title></head><body><h1>Leek soup</h1>' +
      '<p>x</p><h2>Needs</h2><h2></h2><h2>a</h2><h2>b</h2><h2>c</h2></body></html>',
  )
  equal(glance(document, win('  two\n leeks ')), {
    title: 'Soup',
    selection: 'two leeks',
    viewport: { width: 400, height: 800, device: 'phone', theme: 'light' },
    scroll: { x: 0, y: 120 },
    headings: ['Leek soup', 'Needs', 'a', 'b'],
  })
})

test('a page with nothing selected says none', () => {
  let { document } = parseHTML('<title>A</title>')
  equal(glance(document, win()).selection, undefined)
})
