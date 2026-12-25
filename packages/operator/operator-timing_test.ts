import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { type Part, turnRows, unnamedOf } from './operator-timing.ts'

// bdf400215b's 22:24 hit (turn ec0a9efd, call 15a679cf): a code_mode tool call
// of 2579 ms whose stages named compile, command and directory_wait, and left
// 2279 ms that no stage named. A call's stages must say where its time went.
let hit =
  'compile;dur=106, command;dur=194, directory_wait;dur=157;desc="yak/platform /apply"'
let at = Date.parse('2026-12-16T22:24:36.899Z')
let ids = () => ({ turn: mint(), space: mint(), session: mint() })

test('a code_mode call names what its stages cover, and the rest is unnamed', () => {
  equal(unnamedOf(2579, hit), 2279)
})

test('stages that name all of a call leave nothing unnamed', () => {
  equal(unnamedOf(300, 'compile;dur=100, command;dur=200'), 0)
})

test('nested calls made at once overlap, so unnamed time is never negative', () => {
  equal(unnamedOf(300, 'reach;dur=200, calls;dur=250'), 0)
})

test('a wait inside a stage does not hide time no stage names', () => {
  equal(unnamedOf(2000, 'calls;dur=500, store_wait;dur=1500'), 1500)
})

// Turn 7c6092d0, a live call that wrote one row on 2026-12-25.
test('the stages of a live call cover its time without its waits', () => {
  equal(
    unnamedOf(
      2608,
      'prepare;dur=0, open;dur=117, reach;dur=89, calls;dur=1700, hear;dur=483, command;dur=219, run;dur=2491, store_wait;dur=1943, reach_wait;dur=1262',
    ),
    0,
  )
})

test("the host's work before a script runs is in the call, and names its time", () => {
  equal(unnamedOf(300, 'script_prepare;dur=100, command;dur=100'), 100)
})

test('positions, ranges and counts are no time a stage names', () => {
  equal(
    unnamedOf(
      300,
      'at_seat;dur=127, compile;dur=100, compile_from;dur=5, compile_to;dur=105, compile_rows;dur=40, compile_heaviest;dur=900;desc="select"',
    ),
    200,
  )
  equal(unnamedOf(100, 'hops;dur=50, compile;dur=20'), 80)
})

test('run wraps the stages inside it, so it is not counted twice', () => {
  equal(unnamedOf(2100, 'open;dur=10, run;dur=2000, command;dur=1900'), 190)
})

test('the Operator measures dispatch and queue before the tool began, so they name none of its time', () => {
  equal(unnamedOf(300, 'dispatch;dur=100, command;dur=100'), 200)
})

test('prepare is measured up to the tool start too, so it names none of its time', () => {
  equal(unnamedOf(300, 'prepare;dur=100, command;dur=100'), 200)
})

test('a wait made before the run began is in the call, and names its time', () => {
  equal(unnamedOf(300, 'begun;dur=100, command;dur=100'), 100)
})

test('a call with no stages names none of its time', () => {
  equal(unnamedOf(40), 40)
})

test('a slow code_mode call files how much of its time no stage named', () => {
  let rows = turnRows(ids(), {
    phase: 'tool',
    name: 'code_mode',
    at,
    ms: 2579,
    stages: hit,
  } as Part)
  ok(
    JSON.stringify(rows).includes('2279 ms no stage named'),
    JSON.stringify(rows).slice(0, 400),
  )
})

test('a code_mode call whose stages name all of it files no unnamed time', () => {
  let rows = turnRows(ids(), {
    phase: 'tool',
    name: 'code_mode',
    at,
    ms: 300,
    stages: 'compile;dur=100, command;dur=200',
  } as Part)
  ok(!JSON.stringify(rows).includes('no stage named'))
})
