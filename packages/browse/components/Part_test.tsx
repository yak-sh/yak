/** @jsxImportSource react */
// A reply's `show` blocks are drawn from what the page holds.
import { test } from '../testing.ts'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { cache } from '../live.ts'
import { Markdown } from './Markdown.tsx'
import { mount } from './mount.ts'
import './Entity.tsx'
import { componentViews } from '@yaks/session/views'
import { contribute } from './inspect.tsx'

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

test('a shown session says the work it is at, read from the graph', async () => {
  let drop = await contribute([{ componentViews }])
  cache.value = {
    one: {
      ...task('one', 1, 'Draw the map'),
      claim: { eid: 'one', session: 'helper' },
    },
    helper: {
      entity: { eid: 'helper', num: 7, prefix: 'S' },
      session: { eid: 'helper', id: 'helper' },
    },
  }
  let page = mount(<Markdown text={show('S-7')} />)
  assertStringIncludes(page.root.textContent!, 'Draw the map')
  assertEquals(!!page.root.querySelector('a[href="/S-7"]'), true)
  page.free()
  drop()
})

test('a shown session without a claim says the task it worked, else its opening words', async () => {
  let drop = await contribute([{ componentViews }])
  let session = (eid: string, num: number) => ({
    entity: { eid, num, prefix: 'S' },
    session: { eid, id: eid },
  })
  cache.value = {
    two: task('two', 2, 'Ink the map'),
    done: session('done', 8),
    edge: {
      entity: { eid: 'edge' },
      edge: { eid: 'edge', from: 'done', to: 'two' },
      worked: { eid: 'edge' },
    },
    new: session('new', 9),
    said: {
      entity: { eid: 'said' },
      entry: { eid: 'said', session: 'new', seq: 1 },
      content: { eid: 'said', body: 'Survey the river' },
    },
  }
  let page = mount(<Markdown text={show('S-8') + '\n' + show('S-9')} />)
  assertStringIncludes(page.root.textContent!, 'Ink the map')
  assertStringIncludes(page.root.textContent!, 'Survey the river')
  page.free()
  drop()
})
