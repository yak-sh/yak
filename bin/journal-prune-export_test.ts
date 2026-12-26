import { address, blobSchema, memoryBlobs } from '@yaks/blob'
import {
  packedScalar,
  packSchema,
  recordPack,
  storePack,
} from '@yaks/blob/packs'
import { PACKED_TEXT } from '@yaks/blob/sqlite'
import { ddl } from '@yaks/journal'
import { fn, insert, lit, scan, select } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { schema, TABLE } from '../packages/embedding/ddl.ts'
import { packCodes, vectorIn } from '../packages/embedding/vector.ts'
import tools from '../packages/tools/vocab.json' with { type: 'json' }
import session from '../packages/session/vocab.json' with { type: 'json' }
import { METADATA } from '../packages/sqlite/layout.ts'
import { SPINE } from '../packages/sqlite/testing.ts'
import { inventory, stream, verify } from './journal-prune-export.ts'
import { gone, prune, recorded } from './journal-prune.ts'

let d = open(':memory:')
let vocab = loadVocab([tools, session])
for (
  let s of [
    SPINE,
    METADATA,
    ...ddl(vocab),
    ...blobSchema(),
    ...packSchema(),
    ...schema('shared'),
  ]
) d.query(s)
let words = recorded(d)
let word = (key: string, identity = false) =>
  [...words].find(([name, label]) =>
    label == key && (identity ? name != key : name == key)
  )![0]
let put = (name: string, ...rows: Parameters<typeof insert>[1][]) =>
  d.query(insert(name, ...rows))
put('entity', { id: 1, eid: 'fixture' })
put('journal_tx', { id: 3, ts: '2026-12-26T00:00:00.000Z' })
let tx = scan(d, 'journal_tx')
let secret = 'fixture stdout; never put this in the archive'
let sha = address(secret), blobs = memoryBlobs()
recordPack(d, await storePack(blobs, new Map([[sha, secret]])), [sha])
let reads = 0
ok(packedScalar(d, (address) => {
  reads++
  return blobs.now!(address)
}))
let packed = () =>
  Object.values(d.query(select({ cols: [fn(PACKED_TEXT, lit(sha))] }))[0])[0]
let coded = packCodes(Float32Array.of(0.8, -0.6))
put(TABLE, { owner: 1, model: 'fixture', hash: '', vec: coded })
let stable =
  () => [scan(d, 'blob_pack'), scan(d, 'blob_packed'), scan(d, TABLE)]
let other = stable()
let change = (id: number, component: string, tx = 3) => ({
  id,
  tx,
  ordinal: id - 1,
  entity: 1,
  component,
  operation: 'upsert',
})
let row = (
  change: number,
  ordinal: number,
  field: string,
  value: string | null,
  ref: number | null = null,
) => ({
  id: 100 * change + ordinal,
  change,
  ordinal,
  field,
  present: 1,
  value,
  ref,
})
put(
  'journal_change',
  ...gone.map((label, i) => change(i + 1, word(label, i % 2 == 0))),
  change(8, 'doc'),
)
put(
  'journal_field',
  ...['body', 'args', 'value', 'images', 'state', 'stdout'].map((field, i) =>
    row(i + 1, 0, field, JSON.stringify({ stdout: secret }), 1)
  ),
  row(1, 1, vocab.prop('entry', 'seq')!.id!, '27'),
  row(1, 2, 'from', JSON.stringify(secret)),
  row(1, 3, 'session', null, 1),
  row(2, 1, 'name', JSON.stringify(secret)),
  row(3, 1, vocab.prop('result', 'value')!.id!, JSON.stringify(sha), 1),
  row(4, 1, 'source', null, 1),
  row(5, 1, vocab.prop('execution', 'state')!.id!, JSON.stringify('done')),
  row(7 + 1, 0, 'body', JSON.stringify('kept document')),
)
let doc = () => [
  scan(d, 'journal_change').find((r) => r.id == 8),
  scan(d, 'journal_field').find((r) => r.change == 8),
]
let kept = doc()
let lines: string[] = []
let bound = await stream(d, (chunk) => {
  lines.push(...chunk.trimEnd().split('\n'))
})
let all = async function* (lines: string[]) {
  yield* lines
}

test('archive reader checks all rows and rejects a command-output value', async () => {
  let read = await verify(all(lines))
  equal(read.counts, inventory(d, bound).counts)
  equal(Object.values(read.counts).map((r) => r.changes), [1, 1, 1, 1, 1, 1])
  ok(!lines.join('').includes(secret))
  ok(!lines.join('').includes(sha))
  equal(reads, 0)
  let by = (i: number) => JSON.parse(lines[i]).fields
  equal(by(1).map((f: { value: unknown; ref: unknown }) => [f.value, f.ref]), [
    [null, null],
    ['27', null],
    [null, null],
    [null, 1],
  ])
  equal(by(5)[1].value, '"done"')
  let leak = JSON.parse(lines[3])
  leak.fields[0].value = JSON.stringify(secret)
  let corrupted = lines.with(3, JSON.stringify(leak))
  await Promise.all([corrupted, lines.slice(0, -1)].map(async (changed) => {
    let failed = false
    try {
      await verify(all(changed))
    } catch {
      failed = true
    }
    ok(failed)
  }))
})

test('pilot and resume touch exactly the exported history, not packed text, vectors or other history', async () => {
  equal(bound, { through: 8, tx: 3 })
  put('journal_tx', { id: 4, ts: '2026-12-26T00:01:00.000Z' })
  // Simulate a later row with a reusable id inside the change boundary.
  put('journal_change', change(7, 'call', 4), change(9, 'entry', 4))
  put('journal_field', row(7, 0, 'args', JSON.stringify(secret)))
  equal(packed(), secret)
  ok(vectorIn(scan(d, TABLE)[0].vec as Uint8Array) instanceof Int8Array)
  equal(await prune('pilot', d, undefined, { ...bound, pilot: true }), 0)
  equal(scan(d, 'journal_change').map((r) => r.id), [2, 3, 4, 5, 6, 7, 8, 9])
  equal(await prune('prune', d, undefined, bound), 0)
  equal(scan(d, 'journal_change').map((r) => r.id), [7, 8, 9])
  equal(scan(d, 'journal_field').map((r) => r.change), [7, 8])
  equal(doc(), kept)
  equal(scan(d, 'journal_tx').slice(0, 1), tx)
  equal(stable(), other)
  equal(packed(), secret)
  equal(await prune('prune', d, undefined, bound), 0)
  equal(d.query({ t: 'pragma', name: 'quick_check' }), [{ quick_check: 'ok' }])
})
