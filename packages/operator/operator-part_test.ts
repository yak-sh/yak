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
import { loadVocab } from '@yaks/vocab'
import { docs as uxDocs } from '@yaks/ux/vocab'
import {
  appPartLine,
  operatorPartWords,
  parted,
  partRows,
} from './operator-part.ts'
import { liveParts } from './operator-part-browser.ts'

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
  let draw = async (answer: () => Response, seen: string) => {
    let { document } = parseHTML(`<main>${said}</main>`)
    using lent = new DisposableStack()
    lent.defer(lend('document', document))
    lent.defer(frames(queueMicrotask))
    let vocab = loadVocab([...docDocs, ...idDocs, ...uxDocs, {
      $defs: { entity: { component: true, type: 'object', wire: false } },
    }])
    let front = client(vocab, [], { vault: false, wireVault: false })
    lent.defer(() => front.close())
    let lines: string[] = []
    let parts = liveParts(front, SPACE, '/e/{id}', (line) => {
      lines.push(line)
      return Promise.resolve(answer())
    })
    lent.defer(() => parts.close())
    let root = document.querySelector('main')!
    parts.fill(root)
    await until(() => root.textContent?.includes(seen))
    return {
      text: root.textContent,
      lines,
      titles: [...root.querySelectorAll('.Tile_Title')].map((t) =>
        t.textContent
      ),
    }
  }
  let shown = await draw(() =>
    Response.json([{
      entity: { eid: T },
      recipe: { serves: 4 },
      doc: { title: 'Dal' },
    }]), 'Dal')
  assertEquals(
    shown.titles,
    ['Dal'],
  )
  assertEquals(shown.lines, [
    appPartLine(SPACE, 'recipes', '.recipe&.limit=20&*'),
  ])
  assertEquals(
    (await draw(
      () => new Response(null, { status: 403 }),
      'access',
    )).text,
    'You do not have access to recipes.',
  )
  assertEquals(
    (await draw(() => Response.json([]), 'Nothing')).text,
    'Nothing here.',
  )
})
