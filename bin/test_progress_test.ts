import { equal, test } from '@yaks/testing'
import { excused, kept, observe, type Progress, stalled } from './test.ts'

let progress = (): Progress => ({
  name: 'loading tests',
  phase: 'loading',
  at: 0,
  wall: 0,
  count: 0,
  failed: [],
})
let says = (text: string, p: Progress, at: number, wall = at) =>
  observe([new TextEncoder().encode(text)], p, () => at, () => wall)

let late = (p: Progress, at: number, wall = at) =>
  stalled(p, at, wall, 300, 1_000)

test('loading leaves the first test its full idle allowance', async () => {
  let p = progress()
  equal(late(p, 500), false)
  await says('loading a_test.ts\n', p, 500)
  equal(late(p, 1_200), false)
  await says('first ... ', p, 1_200)
  equal(late(p, 1_499), false)
  equal(late(p, 1_500), true)
})

test('each test gets its own allowance', async () => {
  let p = progress()
  await says('first ... ok (1ms)\n', p, 50)
  await says('second ... ', p, 299)
  equal(late(p, 598), false)
  equal(late(p, 599), true)
})

test('a hung startup or fixture load expires even under scheduler contention', async () => {
  let p = progress()
  equal(late(p, 999), false)
  equal(late(p, 1_000), true)
  await says('first ... ok (1ms)\n', p, 50)
  await says('loading b_test.ts\n', p, 500, 700)
  equal(late(p, 600, 60_699), false)
  equal(late(p, 600, 60_700), true)
  equal(p.name, 'loading b_test.ts')
})

test('time the watch was held counts only toward the wall deadline', async () => {
  let p = progress()
  await says('first ... ', p, 100)
  // Held from 200 to 900: the test has had 100 of its 300.
  p.at = excused(p.at, 900, 700, 50)
  equal(late(p, 900), false)
  // Looks on time again, a test that never ends still expires.
  p.at = excused(p.at, 1_099, 50, 50)
  equal(late(p, 1_099), false)
  equal(late(p, 1_100), true)
  // Held at every look, it expires by the wall.
  p.at = excused(p.at, 60_100, 60_000, 50)
  equal(late(p, 60_100), true)
})

test('a hung cleanup is named separately from the test that passed', async () => {
  let p = progress()
  await says('first ... ok (1ms)\nsettling a_test.ts ends\n', p, 50)
  equal(late(p, 350), true)
  equal([p.name, p.count], ['settling a_test.ts ends', 1])
})

test('a failed test is named with the file the runtime said it ran', async () => {
  let p = progress()
  await says(
    'running 2 tests from ./w/a_test.ts\nfirst ... FAILED (1ms)\n',
    p,
    10,
  )
  await says('running 1 test from ./w/b_test.tsx\nsecond ... ', p, 20)
  equal(p.failed, [{ name: 'first', file: 'w/a_test.ts' }])
  equal([p.name, p.file], ['second', 'w/b_test.tsx'])
})

test('what a runtime finished before it was stopped is kept, by file', async () => {
  let p: Progress = { ...progress(), ended: [], files: [] }
  await says(
    'loading a_test.ts\nrunning 1 tests from ./a_test.ts (loaded in 1ms)\n' +
      'first ... ok (2ms)\nloading b_test.ts\n' +
      'running 2 tests from ./b_test.ts (loaded in 1ms)\n' +
      'second ... FAILED (1s)\nthird ... ',
    p,
    10,
  )
  equal(p.ended, [
    { file: 'a_test.ts', name: 'first', ms: 2, ok: true },
    { file: 'b_test.ts', name: 'second', ms: 1000, ok: false },
  ])
  equal(p.files, ['a_test.ts'])
})

test('output kept from a runtime holds its own bytes, not the buffer it was read into', async () => {
  let said = new TextEncoder().encode('first ... ok (1ms)\n')
  let buffer = new Uint8Array(65_536)
  buffer.set(said)
  let into: Uint8Array[] = []
  let stream = async function* () {
    yield await Promise.resolve(buffer.subarray(0, said.length))
  }
  let passed = await Array.fromAsync(kept(stream(), into))
  equal(passed, [said])
  equal(into, [said])
  equal(into[0].buffer.byteLength, said.length)
})
