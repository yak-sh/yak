import { equal, test } from '@yaks/testing'
import type { Bundle, ReadTx } from '@yaks/graph'
import { taskEid } from '@yaks/mail/work'
import { closing } from './support-task.ts'

let thread = '0b8f5a52-6f0e-4d3b-9c1a-2f6d8b0e5a13'
let letter = (eid: string, named: string): Bundle => ({
  entity: { eid },
  mail: {},
  doc: {
    title: 'feedback',
    body: `It scrolls.\n\n—\nthread \`${named}\`\nmore`,
  },
})
let task = (of: string, more = {}): Bundle => ({
  entity: { eid: taskEid(of) },
  task: {},
  ...more,
})
// What the box holds: two letters of this thread, one naming it whole and one
// by its handle, one already done, and one of another thread.
let letters = [
  letter('a', thread),
  letter('b', '#0b8f5a526f'),
  { ...letter('c', thread), archived: {} },
  letter('d', '#0b8f5a52ff'),
]
let tasks = [
  task('a'),
  task('b'),
  task('c', { completed: {} }),
  task('d'),
]
let box: ReadTx = {
  read: () => letters,
  get: (ids) =>
    [...letters, ...tasks].filter((t) => ids.includes(t.entity.eid)),
}
let t = { eid: thread, title: 't', text: 't', link: 'l', completed: null }

test('completing a thread archives its letters and completes the tasks they filed', async () => {
  let done = await closing(box, {
    ...t,
    completed: { at: 'now', by: null },
  })
  equal(done.filter((b) => b.archived).map((b) => b.entity.eid), ['a', 'b'])
  equal(done.filter((b) => b.completed).map((b) => b.entity.eid), [
    taskEid('a'),
    taskEid('b'),
  ])
})

test('a thread still open leaves its tasks', async () => {
  equal(await closing(box, t), [])
})
