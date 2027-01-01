// A persona a package ships as files, kept in a store: worn as the files say
// it, written only where the store holds something else, and a document the
// files dropped leaving it.

import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { kept, shipped } from './shipped.ts'
import { wear } from './worn.ts'
import { voice } from './voice.ts'
import { held, said, world } from './testing.ts'

let file = (meta: string, body: string) => `---\n${meta}\n---\n\n${body}\n`
let base = (contains: string[], reads: string[] = []) =>
  file(
    `persona: {}\ndoc:\n  title: Helper\ncontains: [${
      contains.join(', ')
    }]\nreads: [${reads.join(', ')}]`,
    'Help.',
  )
let doc = (title: string, body: string) => file(`doc:\n  title: ${title}`, body)
let rows = (files: Record<string, string>) => shipped(files, (n) => 'h-' + n)

let FILES = {
  'base.md': base(['tone', 'tools']),
  'tone.md': doc('Tone', 'Be brief.'),
  'tools.md': doc('Tools', 'Read first.'),
}

// A store kept as `files` say, then what keeping `next` writes there.
let keep = async (files: Record<string, string>, next = files) => {
  let g = world()
  await g.apply(await kept(held(g), rows(files)))
  let writes = await kept(held(g), rows(next))
  await g.apply(writes)
  let worn = await wear(held(g), said)('h-base')
  return { writes, text: voice(said)(worn!) }
}

let eids = (bs: Bundle[]) => bs.map((b) => b.entity.eid)

test('a persona kept from its files is said as they say it, in their order', async () => {
  let { text } = await keep(FILES)
  assertEquals(
    text.split('\n').filter((l) => l.startsWith('# ')).map((l) =>
      l.replace(/^# \S+ /, '')
    ),
    ['Helper', 'Tone', 'Tools'],
  )
})

test('keeping it again writes nothing, and a changed file writes its row alone', async () => {
  assertEquals((await keep(FILES)).writes, [])
  let { writes, text } = await keep(FILES, {
    ...FILES,
    'tone.md': doc('Tone', 'Be warm.'),
  })
  assertEquals(eids(writes), ['h-tone'])
  assertEquals(text.includes('Be warm.'), true)
})

test('a document the files no longer hold leaves the persona', async () => {
  let { text } = await keep(FILES, {
    'base.md': base(['tone']),
    'tone.md': FILES['tone.md'],
  })
  assertEquals(text.includes('Read first.'), false)
})

test('a document the persona reads is named under Reads, and moving one there takes it out of the text', async () => {
  let { text } = await keep(FILES, {
    ...FILES,
    'base.md': base(['tone'], ['tools']),
  })
  assertEquals(text.includes('Read first.'), false)
  assertEquals(text.split('## Reads')[1].includes('Tools'), true)
  assertEquals(text.split('## Reads')[0].includes('Be brief.'), true)
})

test('files that do not make one persona are refused', () => {
  assertThrows(() => rows({ 'tone.md': FILES['tone.md'] }))
  assertThrows(() => rows({ ...FILES, 'loose.md': doc('Loose', 'x') }))
  assertThrows(() => rows({ 'base.md': base(['gone']) }))
  assertThrows(() =>
    rows({ 'base.md': file('entity: {eid: x}\npersona: {}', 'x') })
  )
})

test('a topic among the files is a line of the glossary, what it requires under it', async () => {
  let topic = (title: string, cover: string, requires = '') =>
    file(
      `topic: {name: ${title.toLowerCase()}}\ndoc:\n  title: ${title}${requires}`,
      cover,
    )
  let files = {
    'base.md': base(['space']),
    'space.md': topic('Space', 'A place.', '\nrequires: [app]'),
    'app.md': topic('App', 'A thing.'),
  }
  let { text } = await keep(files)
  assertEquals(
    text.includes('- [Space](#hspace): A place.\n  - [App](#happ): A thing.'),
    true,
    text,
  )
  let { writes, text: after } = await keep(files, {
    ...files,
    'space.md': topic('Space', 'A place.'),
    'base.md': base(['space', 'app']),
  })
  assertEquals(writes.some((b) => b.$delete), true)
  assertEquals(
    after.includes('- [Space](#hspace): A place.\n- [App](#happ): A thing.'),
    true,
    after,
  )
})

test('a topic file holds documents the persona need not list, and drops one it stops holding', async () => {
  let space = (holds: string) =>
    file(`topic: {name: space}\ndoc:\n  title: Space\n${holds}`, 'A place.')
  let files = {
    'base.md': base(['space']),
    'space.md': space('contains: [tone, rooms]'),
    'tone.md': doc('Tone', 'Be brief.'),
    'rooms.md': doc('Rooms', 'Shared.'),
  }
  let { text } = await keep(files)
  assertEquals(text.includes('- [Space](#hspace): A place.'), true, text)
  assertEquals(text.includes('Be brief.'), false)
  let { 'rooms.md': _, ...fewer } = files
  let { writes } = await keep(files, {
    ...fewer,
    'space.md': space('contains: [tone]'),
  })
  assertEquals(writes.filter((b) => b.$delete).length, 1)
})
