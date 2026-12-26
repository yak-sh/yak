// Work that held an object is named by what it read, however briefly it ran.
import { equal, test } from '@yaks/testing'
import { ceiling } from './ceiling.ts'
import { HEAVY, measuring, phases } from './measured.ts'

let bound = () => {
  let c = ceiling({ report: () => {} })
  let told: [string, Record<string, unknown>][] = []
  let reads = (rowsRead: number) =>
    c.count({
      shape: () => 'select "t"',
      rowsRead,
      rowsWritten: 0,
      returned: rowsRead,
    })
  let log = (said: string, detail: Record<string, unknown>) =>
    void told.push([said, detail])
  return { told, reads, log, measured: measuring(() => c, log) }
}

test('heavy work is logged with its rows and statements, and light work is not', async () => {
  let { told, reads, measured } = bound()
  let tallied: number[] = []
  let answer = await measured('work', 'light', () => {
    reads(10)
    return 'done'
  }, (read) => tallied.push(read))
  equal([answer, tallied, told], ['done', [10], []])
  await measured('work', 'heavy', () => reads(HEAVY))
  let [[said, { name, read, object, statements }]] = told
  equal([said, name, read, object], ['work', 'heavy', HEAVY, HEAVY])
  equal((statements as { read: number }[]).map((s) => s.read), [HEAVY])
})

test('work that failed is measured and still fails', async () => {
  let { told, reads, measured } = bound()
  let failed = await measured('work', 'broken', () => {
    reads(HEAVY)
    throw new Error('no')
  }).then(() => null, (e) => e.message)
  equal([failed, told.length], ['no', 1])
})

test('light phases that are heavy together are named together', () => {
  let { told, log } = bound()
  let few = phases(log)
  few.add('steps', 1)
  few.end('drain')
  let many = phases(log)
  many.add('steps', HEAVY / 2)
  many.add('steps', HEAVY / 2)
  many.end('drain')
  equal(told, [['drain', {
    read: HEAVY,
    phases: { steps: { n: 2, read: HEAVY } },
  }]])
})
