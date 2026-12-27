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
import { inventory, lf, stream, verify } from './journal-prune-export.ts'
import { gone, prune, recorded } from './journal-prune.ts'
import { redact } from './journal-prune-redact.ts'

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
let said = 'fixture words a person said'
let sha = address(secret), saidSha = address(said), blobs = memoryBlobs()
recordPack(
  d,
  await storePack(blobs, new Map([[sha, secret], [saidSha, said]])),
  [sha, saidSha],
)
// Literal U+2028 and U+2029, as JSON leaves them.
let separated = 'ls -la \u2028 next \u2029 last'
let args = JSON.stringify({ command: separated, token: 'fixture-token' })
let cleared = JSON.stringify({ command: separated, token: '[redacted]' })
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
  row(1, 0, 'body', JSON.stringify(secret), 1),
  row(1, 1, vocab.prop('entry', 'seq')!.id!, '27'),
  row(1, 2, 'from', JSON.stringify(saidSha)),
  row(1, 3, 'session', JSON.stringify('an older row holds its eid')),
  row(2, 0, 'args', args),
  row(2, 1, vocab.prop('call', 'to')!.id!, null, 1),
  row(3, 0, 'value', JSON.stringify({ stdout: secret }), 1),
  row(3, 1, vocab.prop('result', 'value')!.id!, JSON.stringify(sha), 1),
  row(3, 2, 'ms', '12'),
  row(4, 0, 'images', JSON.stringify([secret]), 1),
  row(4, 1, 'source', null, 1),
  row(5, 0, vocab.prop('execution', 'state')!.id!, JSON.stringify('done')),
  row(6, 0, 'stdout', JSON.stringify(secret)),
  row(8, 0, 'body', JSON.stringify('kept document')),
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

let held = (i: number) =>
  JSON.parse(lines[i]).fields.map((
    f: { value: unknown; ref: unknown; omitted: unknown },
  ) => [f.value, f.ref, f.omitted])
let refused = async (changed: string[]) => {
  try {
    await verify(all(changed))
  } catch {
    return true
  }
  return false
}
let edited = (i: number, change: Record<string, unknown>) => {
  let line = JSON.parse(lines[i])
  Object.assign(line.fields[0], change)
  return lines.with(i, JSON.stringify(line))
}

test('the archive keeps arguments, words, addresses and references', () => {
  equal(held(1).slice(1), [
    ['27', null, null],
    [JSON.stringify(saidSha), null, null],
    [JSON.stringify('an older row holds its eid'), null, null],
  ])
  equal(held(2), [[cleared, null, null], [null, 1, null]])
  equal(held(5), [['"done"', null, null]])
})

test('the archive holds no command output, nor the address of any', () => {
  equal(held(3), [[null, null, 'output'], [null, null, 'output'], [
    '12',
    null,
    null,
  ]])
  equal(held(4), [[null, null, 'output'], [null, 1, null]])
  ok(!lines.join('').includes(secret))
  ok(!lines.join('').includes(sha))
  equal(reads, 0)
})

test('the reader counts every field by name, unknown ones among them', async () => {
  let read = await verify(all(lines))
  equal(read.counts, inventory(d, bound).counts)
  let longest = JSON.stringify(secret).length
  equal(
    Object.entries(read.named).filter(([, f]) => f.omitted),
    [
      ['entry.body', { count: 1, omitted: 'unknown', longest }],
      ['result.value', { count: 2, omitted: 'output' }],
      ['output.images', { count: 1, omitted: 'output' }],
      ['attempt.stdout', { count: 1, omitted: 'unknown', longest }],
    ],
  )
  equal(read.redacted, { 'call.args': { assignment: 1 } })
  equal(read.credentials, {})
})

test('the reader finds a credential the export missed', async () => {
  let read = await verify(all(edited(2, { value: args })))
  equal(read.credentials, { 'call.args': { assignment: 1 } })
})

test('an archive splits at LF alone, wherever its bytes are cut', async () => {
  let bytes = new TextEncoder().encode(lines.join('\n') + '\n')
  let cut = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7))
      c.close()
    },
  })
  ok(lines[2].includes('\u2028') && lines[2].includes('\u2029'))
  equal(await Array.fromAsync(lf(cut)), lines)
})

// Joined here, so no scanner takes a fixture for a key.
let key = ['sk', 'ant', 'fixture0123456789'].join('-')
let pem = (body: string, end = true) =>
  ['-----BEGIN RSA ', `PRIVATE KEY-----\n${body}`]
    .concat(end ? ['\n-----END RSA ', 'PRIVATE KEY-----'] : []).join('')
let h = 'yak_secret_fixture-sk-0123456789'
let cleaned = (s: string) => {
  let once = redact(JSON.stringify(s))
  // What is left holds nothing more to take.
  equal(redact(once.value), { value: once.value, kinds: {} })
  return [JSON.parse(once.value), once.kinds]
}

test('a credential goes and the words around it stay', () => {
  equal(
    [
      `run ${key} now`,
      `a\n${pem('MIIfixture')}\nb`,
      `a ${pem('MIIfixture', false)}`,
      'curl -H "Authorization: Bearer abc.def" https://a.test',
      'curl -H "Authorization: Token abc" https://a.test',
      'A_PASSWORD="two words" B=1',
      'AWS_SECRET_ACCESS_KEY=abc/def+1 next',
      'https://a.test/?token=abc&page=2',
      'tool --api-key abc --page 2',
      String.raw`echo "{\"token\":\"abc\",\"page\":2}"`,
    ].map(cleaned),
    [
      ['run [redacted] now', { provider_key: 1 }],
      ['a\n[redacted]\nb', { private_key: 1 }],
      ['a [redacted]', { private_key: 1 }],
      ['curl -H "Authorization: [redacted]" https://a.test', { bearer: 1 }],
      ['curl -H "Authorization: [redacted]" https://a.test', { assignment: 1 }],
      ['A_PASSWORD="[redacted]" B=1', { assignment: 1 }],
      ['AWS_SECRET_ACCESS_KEY=[redacted] next', { assignment: 1 }],
      ['https://a.test/?token=[redacted]&page=2', { assignment: 1 }],
      ['tool --api-key [redacted] --page 2', { assignment: 1 }],
      [
        String.raw`echo "{\"token\":\"[redacted]\",\"page\":2}"`,
        { assignment: 1 },
      ],
    ],
  )
})

test('a credential goes from arguments at any depth', () => {
  let inner = (value: unknown) => ({
    secret: { name: 'A', value },
    list: [{ password: value }],
    page: 2,
  })
  let mark = '[redacted]'
  equal(
    redact(JSON.stringify({ args: JSON.stringify(inner('abc')) })),
    {
      value: JSON.stringify({ args: JSON.stringify(inner(mark)) }),
      kinds: { assignment: 2 },
    },
  )
})

test('a vault handle and ordinary words stay exactly as they were', () => {
  for (
    let s of [
      h,
      `token=${h}`,
      `"token": "${h}", "page": 2`,
      `Authorization: Bearer ${h}`,
      `Authorization: Bearer ${h.replace('secret', 'sentinel')}`,
      'a task-0123456789 and max_tokens: 5',
    ]
  ) equal(redact(JSON.stringify(s)), { value: JSON.stringify(s), kinds: {} })
  let spaced = `{ "token": "${h}", "n": 1.0 }`
  equal(redact(spaced), { value: spaced, kinds: {} })
})

test('the reader refuses output, an unlisted unknown value and a cut archive', async () => {
  let leak = { value: JSON.stringify(secret) }
  equal(
    await Promise.all([
      edited(3, leak),
      edited(3, { ...leak, omitted: null }),
      edited(6, leak),
      edited(6, { omitted: null }),
      lines.slice(0, -1),
    ].map(refused)),
    [true, true, true, true, true],
  )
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
