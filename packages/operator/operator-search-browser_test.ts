import { parseHTML } from 'linkedom'
import { clock, equal, test } from '@yaks/testing'
import { markup } from '@yaks/html'
import { namer } from '@yaks/session/conversation-data'
import type { Bundle } from '@yaks/graph'
import { parse, words } from '@yaks/query'
import { conversationSearch, talk } from './operator-view.ts'
import { searchConversation } from './operator-search-browser.ts'

let entry = (id: string, seq: number, body: string): Bundle => ({
  entity: { eid: id },
  entry: { session: 's', seq },
  content: { body },
})
let ask = entry('ask', 45, 'Find the recipe')
let reply = { ...entry('reply', 47, 'Try lentil soup.'), output: {} }
let html = talk({ entity: { eid: 's' } }, [ask, reply], namer({}), {}, {
  more: true,
})
let find = conversationSearch()
let { document, Event } = parseHTML(
  `<header>${markup(find.search)}</header><main id="content">${
    markup(find.results)
  }<div data-conversation>${html}</div></main>`,
)
let box = document.querySelector<HTMLElement>('[data-conversation]')!
let field = document.querySelector<HTMLInputElement>(
  'header input[type=search]',
)!
let results = document.getElementById(field.getAttribute('aria-controls')!)!
let links = () =>
  [...results.querySelectorAll('a')].map((a) => a.getAttribute('href'))
let type = (q: string) => {
  field.value = q
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

test('conversation search combines the mounted messages with earlier matches, ignores superseded replies and clears in place', async () => {
  let time = clock(), leave = new AbortController()
  let started = Promise.withResolvers<void>()
  let first = Promise.withResolvers<Bundle[]>()
  let calls = 0
  let search = () => {
    started.resolve()
    return ++calls == 1
      ? first.promise
      : Promise.resolve([reply, entry('old', 3, 'Lentil salad')])
  }
  // The title bar is already available while the transcript is loading.
  field.value = 'recipe'
  searchConversation(
    box,
    search,
    leave.signal,
    (e) => {
      throw e
    },
    (_id, opened) => opened(),
    time,
  )
  equal(links(), ['#row-ask'])
  let earlier = time.advance(200)
  await started.promise
  type('LENTIL')
  equal(links(), ['#row-reply'])
  await time.advance(200)
  first.resolve([entry('late', 1, 'lentil')])
  await earlier
  equal(links(), ['#row-reply', '?from=2#row-old'])
  equal(box.hidden, true)
  let next = box.querySelector<HTMLElement>('#row-ask [data-copy]')!
  next.dataset.copy = 'Lentil bread'
  await Promise.resolve()
  equal(links(), ['#row-reply', '#row-ask', '?from=2#row-old'])
  results.querySelector('a')!.click()
  equal(field.value, '')
  equal([box.hidden, results.hidden, links()], [false, true, []])
  type('recipe')
  leave.abort()
  equal([field.value, links()], ['', []])
})

test('a quoted phrase finds mounted and earlier messages and marks the full phrase', async () => {
  let time = clock(), leave = new AbortController()
  searchConversation(
    box,
    (q) =>
      Promise.resolve(
        words(parse(q))[0] == '"lentil soup"'
          ? [entry('old', 3, 'More lentil\nsoup today.')]
          : Array.from({ length: 41 }, (_, i) =>
            entry(`apart-${i}`, 44 - i, 'Lentil and bean soup')),
      ),
    leave.signal,
    (e) => {
      throw e
    },
    (_id, opened) => opened(),
    time,
  )
  type('"lentil soup"')
  equal(links(), ['#row-reply'])
  await time.advance(200)
  equal(links(), ['#row-reply', '?from=2#row-old'])
  equal([...results.querySelectorAll('mark')].map((m) => m.textContent), [
    'lentil soup',
    'lentil soup',
  ])
  type('lentil soup')
  await time.advance(200)
  equal(links().slice(0, 3), [
    '#row-reply',
    '?from=2#row-old',
    '?from=43#row-apart-0',
  ])
  equal(links().length, 40)
  leave.abort()
})
