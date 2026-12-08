// What the record holds of a part: the entry its words came from, found by
// where they were said, and the entry they answered.

import { equal, test } from '@yaks/testing'
import { recorded } from './map.ts'

let entry = (eid: string, seq: number, body: string) => ({
  entity: { eid },
  entry: { session: 's', seq },
  content: { body },
})
let said = entry('e', 9, 'we need to fork more often. go')
let ways = {
  holding: (words: string, by: string) =>
    Promise.resolve(
      by == 'jeff' && said.content.body.includes(words) ? said : undefined,
    ),
  before: (session: string, seq: number) =>
    Promise.resolve(
      session == 's' && seq == 9
        ? entry('p', 8, 'I grepped it myself')
        : undefined,
    ),
}

let cases: [string, Record<string, unknown>, unknown][] = [
  ['a memory quoting a correction finds where it was said', {
    doc: { title: 'Fork', body: 'Jeff:\n\n> we need to fork more often. go' },
    memory: { context: 'on forks' },
    feedback: { by: 'jeff' },
  }, {
    title: 'Fork',
    context: 'on forks',
    feedback: true,
    entry: { eid: 'e', text: said.content.body, before: 'I grepped it myself' },
  }],
  ['an entry is its own source', { ...said, feedback: { by: 'jeff' } }, {
    title: 'we need to fork more often. go',
    feedback: true,
    entry: { eid: 'e', text: said.content.body, before: 'I grepped it myself' },
  }],
  ['a part nobody gave has no entry', {
    doc: { title: 'Map', body: '> we need to fork more often. go' },
  }, { title: 'Map' }],
]

for (let [name, row, want] of cases) {
  test(name, async () => {
    let b = { entity: { eid: 'm' }, ...row }
    let { eid: _, id: __, text: ___, ...got } = await recorded(ways, b, 'M-1')
    equal(got, want)
  })
}
