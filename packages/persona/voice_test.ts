// The document a persona renders as: what leads it, what rides whole, what is
// only named, and what never reaches it.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { said } from './testing.ts'
import { voice, type Worn } from './voice.ts'

let says = (eid: string, num: number | null, title: string, body: string) =>
  ({
    entity: { eid, num, prefix: num ? 'M' : null },
    doc: { title, body },
    memory: {},
  }) as Bundle

let who = (over: Partial<Worn> = {}): Worn => ({
  persona: {
    entity: { eid: 'n1', prefix: 'N', num: 1 },
    doc: { title: 'Shep', body: 'the voice itself' },
    persona: {},
  },
  contains: [],
  names: [],
  topics: [],
  tools: [],
  queries: [],
  goals: [],
  ...over,
})

let told = (over: Partial<Worn> = {}) => voice(said)(who(over))

test('the persona leads: its own doc is the voice', () => {
  assertEquals(told(), '# N-1 Shep\n\nthe voice itself\n')
})

test('what it carries rides whole, a rule between each', () => {
  let out = told({ contains: [says('m1', 3, 'delegation', 'fork the work')] })
  assertEquals(
    out,
    '# N-1 Shep\n\nthe voice itself\n\n---\n\n' +
      '# M-3 delegation\n\nfork the work\n',
  )
})

test('a carried body keeps its own headings — the frame is H1 and a rule', () => {
  let out = told({ contains: [says('m1', 3, 'style', '## Rules\n\n- one')] })
  assert(out.includes('# M-3 style\n\n## Rules\n\n- one'))
})

test('what it only names is one line under its heading', () => {
  let out = told({ names: [says('m9', 9, 'tickets carry signal', 'body')] })
  assert(out.includes('## Reads'))
  assert(out.includes('- M-9 tickets carry signal'))
  assert(!out.includes('body'), 'a named doc said its body')
})

test('an eid a body holds reads as an id, never a uuid', () => {
  let task = '0e513227-de00-4000-8000-000000000001'
  let memory = '352e9920-08ae-436c-94e2-14bd02a37b2d'
  let out = told({
    contains: [says(memory, 3, 'style', `see ${memory} and ${task}`)],
  })
  assert(out.includes('see M-3 and #0e513227de'), out)
})

test('a numberless entity still has an id to show', () => {
  let out = told({ names: [says('m1-2-3-4-5', null, 'unnumbered', '')] })
  assert(/- #\w+ unnumbered/.test(out), out)
})

test('a control byte in a title never reaches the document', () => {
  // Said as a code, never as the byte: a source file carrying one is binary to
  // git, and a binary file cannot be merged (bin/check-bytes.ts).
  let esc = String.fromCharCode(27)
  let out = told({ contains: [says('m1', 3, `be${esc}[31mred`, 'body')] })
  assert(out.includes('# M-3 be[31mred'), out)
  assert(!out.includes(esc), 'an escape reached the reader')
})

test('a doc with no title is its id, and one with no body is its heading', () => {
  let out = told({ contains: [says('m1', 3, '', '')] })
  assertEquals(out.split('---\n\n')[1], '# M-3\n')
})

test('the glossary follows its own text: a line a topic, what it requires under it', () => {
  let q = (eid: string, num: number, title: string, body: string) =>
    ({
      entity: { eid, num, prefix: 'Q' },
      doc: { title, body },
      topic: {},
    }) as Bundle
  let out = told({
    topics: [{
      b: q('q1', 74, 'Space', 'a place\nof its own\n\nMore, left out.'),
      needs: [{ b: q('q2', 75, 'App', ''), needs: [] }],
    }],
    contains: [says('m1', 3, 'style', 'plain')],
  })
  assertEquals(
    out.split('\n\n---\n\n').slice(0, 3).map((p) => p.split('\n\n').at(-1)),
    [
      'the voice itself',
      '- [Space](Q-74): a place of its own\n  - [App](Q-75)',
      'plain\n',
    ],
  )
})
