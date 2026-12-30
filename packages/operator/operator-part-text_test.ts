/** A reply's `show` blocks said in words, where the reply leaves as text. */
import { assert, assertEquals } from '@std/assert'
import { docs as docDocs } from '@yaks/doc/vocab'
import { docs as idDocs } from '@yaks/id/vocab'
import { test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { heardBy, linkIn, partsSaid, readerOf } from './operator-part-text.ts'

let vocab = loadVocab([...docDocs, ...idDocs, {
  $defs: { entity: { component: true, type: 'object', wire: false } },
}])
let rows = [
  {
    entity: { eid: '6f1d2c3a-0000-4000-8000-000000000002' },
    doc: { title: 'Pack the tent' },
  },
  {
    entity: { eid: '6f1d2c3a-0000-4000-8000-000000000003' },
    doc: { title: 'Buy fuel' },
  },
]
let asked: string[] = []
let g = {
  vocab,
  read: (line: string) => {
    asked.push(line)
    return Promise.resolve(
      line.includes('.entity.eid=') ? rows.slice(0, 1) : rows,
    )
  },
} as unknown as Parameters<typeof partsSaid>[0]
let text = 'Here:\n```show\n.doc\n```\nand\n```show\n' + rows[0].entity.eid +
  '\n```\nDone.'

test('shown parts leave as their titles, never the raw block', async () => {
  let said = await partsSaid(g, text, { person: 'p' })
  assert(!said.includes('```'), said)
  assert(said.includes('Pack the tent') && said.includes('Buy fuel'), said)
  assert(said.startsWith('Here:\n- '), said)
  assert(said.endsWith('Done.'), said)
  assertEquals(asked[0], '.doc&.limit=20&*')
})

test('with nobody to read as, a part is the words that name it', async () => {
  assertEquals(
    await partsSaid(g, 'A\n```show\n.doc\n```', undefined),
    'A\n`.doc`',
  )
})

test('a part links to its entity in the space', async () => {
  let said = await partsSaid(
    g,
    'A\n```show\n' + rows[0].entity.eid + '\n```',
    { person: 'p' },
    linkIn('https://yaks.app', 'camp'),
  )
  assert(
    said.includes(
      `(https://yaks.app/camp/tasks?item=${rows[0].entity.eid})`,
    ),
    said,
  )
  assert(said.includes('Pack the tent'), said)
})

test("a group answer reads its parts as nobody, a person's own as them", async () => {
  let group = { person: 'room', writer: 'p', group: ['+12695550143'] }
  let room = { person: 'room', writer: 'p' }
  asked.length = 0
  assertEquals(
    await partsSaid(g, 'A\n```show\n.doc\n```', readerOf(group)),
    'A\n`.doc`',
  )
  assertEquals(
    await partsSaid(g, 'A\n```show\n.doc\n```', readerOf(room)),
    'A\n`.doc`',
  )
  assertEquals(asked, [])
  assertEquals(readerOf({ person: 'p' }), { person: 'p' })
  assertEquals(readerOf({ person: 'p' }, 'editor'), {
    person: 'p',
    level: 'editor',
  })
  assertEquals(heardBy('p', [], 'owner'), { person: 'p', level: 'owner' })
})

test('an answer posted to a shared chat room reads its parts as nobody', async () => {
  let said = (addressed?: string) => ({
    entity: { eid: 'm' },
    chat_message: { via: 'discord', ...addressed ? { addressed } : {} },
  })
  asked.length = 0
  for (
    let items of [[said('mention')], [said()], [said('direct'), said('reply')]]
  ) {
    assertEquals(
      await partsSaid(g, 'A\n```show\n.doc\n```', heardBy('ada', items)),
      'A\n`.doc`',
    )
  }
  assertEquals(asked, [])
  assertEquals(heardBy('ada', [said('direct')]), { person: 'ada' })
  assertEquals(heardBy('ada', [{ entity: { eid: 'e' } }]), { person: 'ada' })
})

test("a part naming an app lists that app's rows, read as the person", async () => {
  let reads: string[][] = []
  let app = (person: string, slug: string, query: string) => {
    reads.push([person, slug, query])
    return Promise.resolve(slug == 'camp' ? { rows, vocab } : undefined)
  }
  let block = (said: string) => 'A\n```show\n' + said + '\n```'
  let link = linkIn('https://yaks.app', 'camp')
  let said = await partsSaid(g, block('camp: .doc'), { person: 'p' }, link, app)
  assert(said.includes('Pack the tent') && said.includes('Buy fuel'), said)
  assert(!said.includes('https://yaks.app'), said)
  assertEquals(reads, [['p', 'camp', '.doc&.limit=20&*']])
  assertEquals(
    await partsSaid(g, block('away: .doc'), { person: 'p' }, link, app),
    'A\n`away: .doc`',
  )
  reads.length = 0
  assertEquals(
    await partsSaid(g, block('camp: .doc'), undefined, link, app),
    'A\n`camp: .doc`',
  )
  assertEquals(reads, [])
})

test('a form a reply shows leaves as its name, and the reply still goes', async () => {
  assertEquals(
    await partsSaid(g, 'A\n```show\n{"SignIn":{}}\n```\nB', { person: 'p' }),
    'A\n`SignIn`\nB',
  )
})

test('a short handle written without its # is a part, not a raw block', async () => {
  let said = await partsSaid(g, 'A\n```show\n6f1d2c3a00\n```', { person: 'p' })
  assert(!said.includes('```') && said.includes('Pack the tent'), said)
})

test('a text message gets its rows as plain words', async () => {
  let said = await partsSaid(
    g,
    'A\n```show\n.doc\n```',
    { person: 'p' },
    undefined,
    undefined,
    'plain',
  )
  assert(!/[\\\[\]`]/.test(said), said)
  assert(said.includes('Pack the tent') && said.includes('Buy fuel'), said)
})
