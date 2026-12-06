// Compaction keeps a model transcript valid while replacing an old prefix
// with its summary.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { context, prefix, suffix } from './compact.ts'

let entry = (
  seq: number,
  comps: Record<string, Record<string, unknown>>,
): Bundle => ({ entity: { eid: `e${seq}` }, entry: { seq }, ...comps })

let ids = (bs: Bundle[]) => bs.map((b) => b.entity.eid)

test('a summary leaves the newest lines, fewer past the weight they may fill', () => {
  let entries = [1, 2, 3, 4, 5, 6].map((n) =>
    entry(n, { content: { body: `line ${n}` } })
  )
  let cut = (sizes: number[], most: number, least?: number) =>
    ids(prefix(entries, sizes, { lines: 3, most, least }))
  assertEquals(cut([1, 1, 1, 1, 1, 1], 100), ['e1', 'e2', 'e3'])
  assertEquals(cut([1, 1, 1, 1, 50, 1], 20), ['e1', 'e2', 'e3', 'e4', 'e5'])
  // More stay where the summarizer could not read the rest.
  assertEquals(cut([1, 1, 1, 1, 1, 1], 100, 5), ['e1'])
  // The oldest line is always summarized.
  assertEquals(cut([1, 1, 1, 1, 1, 1], 100, 100), ['e1'])
})

test('a compaction prefix keeps a result with its call, or summarizes both', () => {
  let entries = [
    entry(1, { content: { body: 'x'.repeat(160) } }),
    entry(2, { ask: { to: 'model' } }),
    entry(3, { call: { to: 'tool', id: 'c1' } }),
    entry(4, { content: { body: 'arrived while the call ran' } }),
    entry(5, { result: { call: 'e3' }, content: { body: 'done' } }),
  ]
  let cut = (most: number) =>
    ids(prefix(entries, [40, 1, 5, 1, 1], { lines: 2, most }))
  // The newest two lines reach back to the call their result answers.
  assertEquals(cut(10), ['e1', 'e2'])
  // Where the call does not fit, the result is summarized with it.
  assertEquals(cut(3), ['e1', 'e2', 'e3', 'e4', 'e5'])
})

test('progress stays paired with its call across windows and checkpoints', () => {
  let entries = [
    entry(1, { content: { body: 'start' } }),
    entry(2, { call: { to: 'tool', id: 'c1' } }),
    entry(3, { tool_progress: { call: 'e2' }, content: { body: 'working' } }),
    entry(4, { content: { body: 'later input' } }),
  ]
  assertEquals(suffix(entries, 2).map((b) => b.entity.eid), ['e2', 'e3', 'e4'])
  assertEquals(ids(prefix(entries, [40, 1, 1, 1], { lines: 3, most: 3 })), [
    'e1',
  ])
  let mark = entry(5, {
    checkpoint: { through: 'e2' },
    content: { body: 'summary' },
  })
  assertEquals(context([...entries, mark]).map((b) => b.entity.eid), [
    'e5',
    'e2',
    'e3',
    'e4',
  ])
})

test('a checkpoint keeps the persona verbatim and drops a note held for its turn, keeping one after it', () => {
  let note = (seq: number) =>
    entry(seq, { prompt: { scope: 'turn' }, content: { body: 'opened' } })
  let entries = [
    entry(1, { prompt: { scope: 'local' }, content: { body: 'persona' } }),
    note(2),
    entry(3, { content: { body: 'their words' } }),
    entry(4, { content: { body: 'later' } }),
    note(5),
    entry(6, { checkpoint: { through: 'e3' }, content: { body: 'summary' } }),
  ]
  assertEquals(context(entries).map((b) => b.entity.eid), [
    'e1',
    'e6',
    'e4',
    'e5',
  ])
})
