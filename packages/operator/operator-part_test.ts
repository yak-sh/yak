/** A reply's `show` block: its place as the server draws it, filled live. */
import { assertEquals } from '@std/assert'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { client } from '@yaks/client'
import { docs as docDocs } from '@yaks/doc/vocab'
import { docs as idDocs } from '@yaks/id/vocab'
import { markup } from '@yaks/html'
import { Markdown } from '@yaks/markdown'
import { frames } from '../preact/draw.ts'
import { lend, test, until } from '@yaks/testing'
import type { Frame } from '@yaks/sync'
import { loadVocab } from '@yaks/vocab'
import { docs as uxDocs } from '@yaks/ux/vocab'
import {
  appPartLine,
  operatorPartWords,
  parted,
  partRows,
} from './operator-part.ts'
import { liveParts } from './operator-part-browser.ts'
import { drawnParts } from './operator-part-drawn.ts'

let SPACE = '6f1d2c3a-0000-4000-8000-000000000001'
let T = '6f1d2c3a-0000-4000-8000-000000000002'
let D = '6f1d2c3a-0000-4000-8000-000000000003'

test('a shown task and decision are drawn live where the server left their places', async () => {
  let said = markup(h(
    'div',
    {},
    parted(
      SPACE,
      h(Markdown, {
        source: 'One:\n\n```show\nT-9\n```\n\n```show\nT-10\n```\n',
      }),
    ),
  ))
  let { document } = parseHTML(`<main>${said}</main>`)
  using lent = new DisposableStack()
  lent.defer(lend('document', document))
  lent.defer(frames(queueMicrotask))
  let vocab = loadVocab([
    ...docDocs,
    ...idDocs,
    ...uxDocs,
    operatorPartWords,
    {
      $defs: {
        entity: { component: true, type: 'object', wire: false },
        task: { component: true, properties: { status: { type: 'string' } } },
        decision: {
          component: true,
          properties: { question: { type: 'string' } },
        },
      },
    },
  ])
  let front = client(vocab, [], { vault: false, wireVault: false })
  lent.defer(() => front.close())
  front.mutate(partRows(SPACE, [{
    entity: { eid: T, num: 9, prefix: 'T' },
    task: { status: 'wip' },
    doc: { title: 'Print the recipe cards' },
  }, {
    entity: { eid: D, num: 10, prefix: 'T' },
    task: { status: 'open' },
    decision: { question: 'Which paper?' },
    doc: { title: 'Choose the paper for the printed cards' },
  }]))
  let parts = liveParts(front, SPACE, '/e/{id}')
  lent.defer(() => parts.close())
  let root = document.querySelector('main')!
  parts.fill(root)
  await until(() => root.querySelectorAll('.Tile').length == 2)
  assertEquals(
    [...root.querySelectorAll('.Tile_Title')].map((t) => t.textContent),
    ['Print the recipe cards', 'Choose the paper for the printed cards'],
  )
})

test('an app’s rows are read through the door as the viewer, and a refusal or none is said', async () => {
  let said = markup(h(
    'div',
    {},
    parted(
      SPACE,
      h(Markdown, { source: '```show\nrecipes: .recipe\n```\n' }),
    ),
  ))
  let draw = async (first: Omit<Frame, 'id'>, seen: string) => {
    let { document } = parseHTML(`<main>${said}</main>`)
    let lent = new DisposableStack()
    lent.defer(lend('document', document))
    lent.defer(frames(queueMicrotask))
    let vocab = loadVocab([...docDocs, ...idDocs, ...uxDocs, {
      $defs: { entity: { component: true, type: 'object', wire: false } },
    }])
    let front = client(vocab, [], { vault: false, wireVault: false })
    lent.defer(() => front.close())
    let lines: string[] = []
    let hear: (frame: Omit<Frame, 'id'>) => void = () => {}
    let parts = liveParts(front, SPACE, '/e/{id}', (line, to) => {
      lines.push(line)
      hear = to
      queueMicrotask(() => to(first))
      return () => void lines.pop()
    })
    lent.defer(() => parts.close())
    let root = document.querySelector('main')!
    parts.fill(root)
    let titles = () =>
      [...root.querySelectorAll('.Tile_Title')].map((t) => t.textContent)
    await until(() => root.textContent?.includes(seen))
    return {
      text: root.textContent,
      lines,
      titles,
      root,
      say: (frame: Omit<Frame, 'id'>) => hear(frame),
      [Symbol.dispose]: () => lent.dispose(),
    }
  }
  let dal = { entity: { eid: T }, recipe: { serves: 4 }, doc: { title: 'Dal' } }
  {
    using shown = await draw({ bundles: [dal] }, 'Dal')
    assertEquals(shown.titles(), ['Dal'])
    assertEquals(shown.lines, [
      appPartLine(SPACE, 'recipes', '.recipe&.limit=20&*'),
    ])
    // a row changed in the app, then one added, then one gone
    shown.say({ bundles: [{ ...dal, doc: { title: 'Dal makhani' } }] })
    await until(() => shown.root.textContent?.includes('makhani'))
    shown.say({
      bundles: [{ entity: { eid: D }, recipe: {}, doc: { title: 'Naan' } }],
    })
    await until(() => shown.titles().length == 2)
    assertEquals(shown.titles(), ['Dal makhani', 'Naan'])
    shown.say({ gone: [T] })
    await until(() => shown.titles().length == 1)
    assertEquals(shown.titles(), ['Naan'])
  }
  {
    using none = await draw({
      refused: { error: 'CallError', message: 'no', code: 'access' },
    }, 'access')
    assertEquals(none.text, 'You do not have access to recipes.')
  }
  {
    using empty = await draw({ bundles: [] }, 'Nothing')
    assertEquals(empty.text, 'Nothing here.')
  }
})

test('a part the server read is drawn in its first HTML and stands until the page has its answer', async () => {
  let row = {
    entity: { eid: T, num: 9, prefix: 'T' },
    task: { status: 'wip' },
    doc: { title: 'Print the recipe cards' },
  }
  let source =
    '```show\nT-9\n```\n\n```show\n.task\n```\n\n```show\nT-11\n```\n'
  let said = markup(h(
    'div',
    {},
    parted(
      SPACE,
      h(Markdown, { source }),
      drawnParts({ 'id:T-9': [row], 'query:.task': [row] }),
    ),
  ))
  let { document } = parseHTML(`<main>${said}</main>`)
  let root = document.querySelector('main')!
  let titles = () =>
    [...root.querySelectorAll('.Tile_Title')].map((t) => t.textContent)
  // the two it read are drawn; the third is its place
  assertEquals(titles(), ['Print the recipe cards', 'Print the recipe cards'])
  assertEquals(root.querySelectorAll('[data-drawn]').length, 2)
  assertEquals(
    root.querySelector('[data-part]:last-child code')?.textContent,
    'T-11',
  )
  using lent = new DisposableStack()
  lent.defer(lend('document', document))
  lent.defer(frames(queueMicrotask))
  let vocab = loadVocab([...docDocs, ...idDocs, ...uxDocs, operatorPartWords, {
    $defs: {
      entity: { component: true, type: 'object', wire: false },
      task: { component: true, properties: { status: { type: 'string' } } },
    },
  }])
  let front = client(vocab, [], { vault: false, wireVault: false })
  lent.defer(() => front.close())
  front.mutate(partRows(SPACE, [row]))
  let parts = liveParts(front, SPACE, '/e/{id}')
  lent.defer(() => parts.close())
  parts.fill(root)
  // what the server drew stands while the page asks
  assertEquals(titles(), ['Print the recipe cards', 'Print the recipe cards'])
  await until(() => !root.querySelector('[data-drawn]'))
  assertEquals(titles(), ['Print the recipe cards', 'Print the recipe cards'])
})

test('what a person types into an unstored part stays in it, and is what the form sends', async () => {
  let said = markup(h(
    'div',
    {},
    parted(
      SPACE,
      h(Markdown, { source: '```show\n{"$signin": {"SignIn": {}}}\n```\n' }),
    ),
  ))
  let { document } = parseHTML(`<main>${said}</main>`)
  using lent = new DisposableStack()
  lent.defer(lend('document', document))
  lent.defer(frames(queueMicrotask))
  let posted: string[] = []
  lent.defer(lend('fetch', (_: unknown, init: { body: URLSearchParams }) => {
    posted.push(String(init.body))
    return Promise.resolve(new Response('{}'))
  }))
  let vocab = loadVocab([...docDocs, ...idDocs, ...uxDocs, operatorPartWords, {
    $defs: { entity: { component: true, type: 'object', wire: false } },
  }])
  let front = client(vocab, [], { vault: false, wireVault: false })
  lent.defer(() => front.close())
  let parts = liveParts(front, SPACE, '/e/{id}')
  lent.defer(() => parts.close())
  let root = document.querySelector('main')!
  parts.fill(root)
  await until(() => root.querySelector('[name=address]'))
  let field = root.querySelector('[name=address]') as HTMLInputElement
  let Event = document.defaultView!.Event
  field.value = 'ada@example.com'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await until(() =>
    front.read('.SignIn&.local&*').some((b) =>
      (b.SignIn as { address?: string }).address == 'ada@example.com'
    )
  )
  await new Promise((done) => setTimeout(done, 20))
  root.querySelector('form')!.dispatchEvent(
    new Event('submit', { bubbles: true, cancelable: true }),
  )
  await until(() => posted.length)
  assertEquals(posted, ['address=ada%40example.com'])
  await until(() => root.querySelector('[name=code]'))
})
