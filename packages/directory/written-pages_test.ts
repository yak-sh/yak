// An app's writes are read a page at a time by when they were made
// (directory.ts `byWritten`), and one save writes many at one moment.
import { graph } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import { directoryPages } from '@yaks/query/paged'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { byWritten } from './directory.ts'

let vocab = loadVocab({
  $defs: {
    entity: {
      component: true,
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    written: {
      component: true,
      properties: {
        app: { type: 'string' },
        path: { type: 'string' },
        at: { type: 'string', format: 'date-time' },
      },
    },
  },
})

test('pages of writes that split a moment hold every write once', async () => {
  let g = graph({ storage: ram(vocab), vocab })
  // Seven writes over three moments, made out of eid order.
  await g.apply(
    ['e', 'b', 'g', 'a', 'd', 'c', 'f'].map((eid, i) => ({
      entity: { eid },
      written: {
        app: 'x',
        path: eid,
        at: `2026-12-0${1 + i % 3}T00:00:00.000Z`,
      },
    })),
  )
  let read = (q: Built) => g.read(q) as Promise<never[]>
  for (let size of [1, 2, 3, 7]) {
    let rows = await directoryPages(
      read,
      line`.written.app=x&.fields=written.path,written.at`,
      size,
      byWritten,
    ) as { entity: { eid: string } }[]
    equal(rows.map((r) => r.entity.eid).sort().join(''), 'abcdefg')
  }
})
