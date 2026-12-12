// Every adapter exposes byte values through the graph storage interface.
import { throws } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle, Storage } from '@yaks/graph'
import { after } from '@yaks/fp'
import { match, reads } from '@yaks/graph/declared'
import { binaryVocab } from './binary_fixture.ts'
import { graphTests } from './testing.ts'

let bytes = (b: Bundle): Uint8Array | undefined =>
  (b.document as { bytes?: Uint8Array }).bytes
let put = async (
  s: Storage,
  eid: string,
  value: Uint8Array | null,
) => (await s.tx((tx) =>
  tx.patch([{ entity: { eid }, document: { bytes: value } }])
))
let ids = async (s: Storage, query: string) =>
  (await s.read(query)).map((b) => b.entity.eid)

await graphTests(async ({ store, test }) => {
  let make = () => store(binaryVocab, { number: false })
  let roundtrip = await make()
  let input = Uint8Array.of(99, 0, 255, 128, 42, 99).subarray(1, 5)
  await put(roundtrip, 'bytes', input)
  input.fill(17)
  test('binary storage copies the byte view, not its surrounding buffer', async () => {
    assertEquals(
      bytes((await roundtrip.get(['bytes']))[0]),
      Uint8Array.of(0, 255, 128, 42),
    )
    assertEquals(
      bytes((await roundtrip.read('.document'))[0]),
      Uint8Array.of(0, 255, 128, 42),
    )
    assertEquals(await roundtrip.rows('.document .fields=document.bytes'), [
      { eid: 'bytes', 'document.bytes': Uint8Array.of(0, 255, 128, 42) },
    ])
  })

  let changed = await make()
  await put(changed, 'bytes', Uint8Array.of(1, 2))
  test('binary patches replace the value and preserve it when omitted', async () => {
    await put(changed, 'bytes', Uint8Array.of(255, 0, 128))
    await changed.tx((tx) =>
      tx.patch([{
        entity: { eid: 'bytes' },
        document: { title: 'kept' },
      }])
    )
    assertEquals(
      bytes((await changed.get(['bytes']))[0]),
      Uint8Array.of(255, 0, 128),
    )
  })

  let cleared = await make()
  await put(cleared, 'bytes', Uint8Array.of(0, 255))
  test('a null patch clears previously stored bytes', async () => {
    await put(cleared, 'bytes', null)
    assertEquals(bytes((await cleared.get(['bytes']))[0]), undefined)
    assertEquals(await ids(cleared, '.document.bytes'), [])
  })

  let empty = await make()
  await put(empty, 'empty', new Uint8Array())
  await put(empty, 'null', null)
  await put(empty, 'full', Uint8Array.of(0, 255, 128))
  test('zero bytes remain a BLOB, distinct from a cleared property', async () => {
    assertEquals(bytes((await empty.get(['empty']))[0]), new Uint8Array())
    assertEquals(bytes((await empty.get(['null']))[0]), undefined)
    assertEquals(await ids(empty, '.document.bytes'), ['empty', 'full'])
    assertEquals(await ids(empty, '!document.bytes'), ['empty', 'null'])
    assertEquals(
      await empty.rows('.document.bytes .fields=document.bytes'),
      [
        { eid: 'empty', 'document.bytes': new Uint8Array() },
        { eid: 'full', 'document.bytes': Uint8Array.of(0, 255, 128) },
      ],
    )
  })

  let filters = await make()
  await put(filters, 'a', Uint8Array.of(0, 255, 128))
  await put(filters, 'b', Uint8Array.of(0, 255))
  await put(filters, 'c', Uint8Array.of(255))
  await put(filters, 'empty', new Uint8Array())
  await put(filters, 'null', null)
  for (
    let [operand, expected] of [
      ['AP+A', ['a']],
      ['AP8=', ['b']],
      ['AP8', ['b']],
      ['AP+A,/w==', ['a', 'c']],
    ] as const
  ) {
    test(`binary equality and lists compare ${operand} by bytes`, async () => {
      assertEquals(await ids(filters, `.document.bytes=${operand}`), [
        ...expected,
      ])
    })
  }
  test('binary inequality compares base64 operands by bytes', async () => {
    assertEquals(await ids(filters, '.document.bytes!=AP8='), [
      'a',
      'c',
      'empty',
      'null',
    ])
  })
  for (let operand of ['%', 'A', 'AP9=', 'AP8===']) {
    test(`binary query operands refuse malformed base64 ${operand}`, async () => {
      await throws(() => filters.read(`.document.bytes=${operand}`), 'base64')
    })
  }
  for (
    let query of [
      '.document.bytes~=AP8=',
      '.document.bytes<AP8=',
      '.document.bytes=AA==..AQ==',
    ]
  ) {
    test(`binary query operands refuse text operation ${query}`, async () => {
      await throws(() => filters.read(query), 'cannot compile')
    })
  }

  let aggregates = await make()
  await put(aggregates, 'a', Uint8Array.of(255))
  await put(aggregates, 'b', Uint8Array.of(0, 255))
  await put(aggregates, 'c', Uint8Array.of(0, 255))
  await put(aggregates, 'empty', new Uint8Array())
  await put(aggregates, 'null', null)
  test('binary ordering retains byte values and content identity', async () => {
    assertEquals(await ids(aggregates, '.document .order=document.bytes'), [
      'null',
      'empty',
      'c',
      'b',
      'a',
    ])
  })
  test('binary distinct retains byte values and content identity', async () => {
    assertEquals(await aggregates.rows('.document .distinct=document.bytes'), [
      { value: new Uint8Array() },
      { value: Uint8Array.of(0, 255) },
      { value: Uint8Array.of(255) },
    ])
  })
  test('binary tally retains byte values and content identity', async () => {
    assertEquals(await aggregates.rows('.document .tally=document.bytes'), [
      { value: new Uint8Array(), n: 1 },
      { value: Uint8Array.of(0, 255), n: 2 },
      { value: Uint8Array.of(255), n: 1 },
    ])
  })

  let isolated = await make()
  await put(isolated, 'a', Uint8Array.of(0, 255))
  test('mutating bytes returned by get, read or projection cannot change storage', async () => {
    bytes((await isolated.get(['a']))[0])!.fill(1)
    bytes((await isolated.read('.document'))[0])!.fill(2)
    let row = (await isolated.rows('.document .fields=document.bytes'))[0]
    ;(row['document.bytes'] as Uint8Array).fill(3)
    assertEquals(bytes((await isolated.get(['a']))[0]), Uint8Array.of(0, 255))
  })

  let joins = await make()
  if (await joins.tx((tx) => !!tx.bindings)) {
    await put(joins, 'a', Uint8Array.of(0, 255))
    await put(joins, 'b', Uint8Array.of(0, 255))
    await put(joins, 'c', Uint8Array.of(255, 0))
    let joined = match(
      '$left .document.bytes=$bytes; $right .document.bytes=$bytes',
    )
    test('rule joins compare independently held bytes by content', async () => {
      let [found] = await joins.tx((tx) =>
        tx.bindings!([joined], [], reads(joined, binaryVocab))
      )
      assertEquals(found.map((b) => b.entities.join(':')).sort(), [
        'a:a',
        'a:b',
        'b:a',
        'b:b',
        'c:c',
      ])
      assertEquals(
        found.find((b) => b.entities[0] == 'a')?.vars.bytes,
        Uint8Array.of(0, 255),
      )
    })

    let pending = match('.document.bytes=$bytes')
    test('rule bindings preserve new and unchanged bytes in pending rows', async () => {
      let [found] = await joins.tx((tx) =>
        tx.bindings!([pending], [
          { entity: { eid: 'a' }, document: { title: 'changed' } },
          { entity: { eid: 'd' }, document: { bytes: Uint8Array.of(254) } },
        ], reads(pending, binaryVocab))
      )
      let byId = Object.fromEntries(
        found.map((b) => [b.entities[0], b.vars.bytes]),
      )
      assertEquals(byId, { a: Uint8Array.of(0, 255), d: Uint8Array.of(254) })
    })
  }
  let visible = await make()
  await put(visible, 'a', Uint8Array.of(0, 255))
  test('binary writes are visible in their transaction', async () => {
    await visible.tx((tx) =>
      after(
        tx.patch([{
          entity: { eid: 'a' },
          document: { bytes: Uint8Array.of(128) },
        }]),
        () =>
          after(tx.get(['a']), (held) => {
            assertEquals(bytes(held[0]), Uint8Array.of(128))
            return after(
              tx.read('.document'),
              (read) => assertEquals(bytes(read[0]), Uint8Array.of(128)),
            )
          }),
      )
    )
  })

  let rollback = await make()
  await put(rollback, 'a', Uint8Array.of(0, 255))
  test('binary writes roll back on failure', async () => {
    await throws(
      () =>
        rollback.tx((tx) =>
          after(
            tx.patch([{
              entity: { eid: 'a' },
              document: { bytes: Uint8Array.of(128) },
            }]),
            () => {
              throw new Error('rollback bytes')
            },
          )
        ),
      'rollback bytes',
    )
    assertEquals(bytes((await rollback.get(['a']))[0]), Uint8Array.of(0, 255))
  })
})
