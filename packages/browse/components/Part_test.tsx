/** @jsxImportSource react */
// A reply's `show` blocks are drawn from what the page holds.
import { test } from '../testing.ts'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { cache } from '../live.ts'
import { Markdown } from './Markdown.tsx'
import { mount } from './mount.ts'
import './Entity.tsx'

let task = (eid: string, num: number, title: string) => ({
  entity: { eid, num, prefix: 'T' },
  doc: { eid, title, body: '' },
  task: { eid },
})
let show = (body: string) => '```show\n' + body + '\n```'

test('a show block draws an entity and a query, else says its words', () => {
  cache.value = {
    one: task('one', 1, 'Draw the map'),
    two: task('two', 2, 'Ink the map'),
  }
  let text = [
    show('T-1'),
    show('.task'),
    show('recipes: .recipe'),
    show('{"$rate":{"Slider":{"value":5}}}'),
    // a view nothing draws it as would be its stored JSON
    '```show Nope\nT-2\n```',
  ].join('\n\n')
  let page = mount(<Markdown text={text} />)
  assertEquals(page.root.querySelectorAll('a.Row').length, 3)
  assertStringIncludes(page.root.textContent!, 'Ink the map')
  assertEquals(
    [...page.root.querySelectorAll('code')].map((c) => c.textContent),
    ['recipes: .recipe', 'rate', 'T-2'],
  )
  page.free()
})
