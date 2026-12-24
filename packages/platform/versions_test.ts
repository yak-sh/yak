import { equal, test } from '@yaks/testing'
import { backTo, deployedOver, type Switch, type Version } from './versions.ts'

// Versions by number, newest first, each its own files; and the pointer's
// moves, each from one number to another at a moment.
let kept = (...numbers: number[]): Version[] =>
  numbers.sort((a, b) => b - a).map((version) => ({
    eid: `v${version}`,
    version,
    at: '',
    files: { 'index.html': String(version) },
    worker: '',
  }))
let moved = (...pairs: [number | null, number][]): Switch[] =>
  pairs.map(([from, to], i) => ({
    switched: {
      from: from == null ? null : `v${from}`,
      to: `v${to}`,
      at: String(i),
    },
  }))
let back = (all: Version[], moves: Switch[], now: number, asked?: number) =>
  backTo(all, moves, now, asked)?.version

test('putting an app back selects what was live before this went out', () => {
  let all = kept(1, 2, 3)
  // v3 went out over v2.
  equal(back(all, moved([null, 1], [1, 2], [2, 3]), 3), 2)
  // Rolled back to v1, then v3 deployed over it: back is v1, not v2.
  equal(back(all, moved([null, 1], [1, 2], [2, 1], [1, 3]), 3), 1)
  // Rolled back to v1 and forward to v3 again: its own deploy's move counts.
  equal(back(all, moved([null, 1], [1, 2], [2, 3], [3, 1], [1, 3]), 3), 2)
  // With no move on record, the next number down.
  equal(back(all, [], 3), 2)
  equal(back(all, [], 1), undefined)
})

test('a version asked for by number is selected, newer ones included', () => {
  let all = kept(1, 2, 3)
  equal(back(all, [], 1, 3), 3)
  equal(back(all, [], 3, 9), undefined)
})

// A deploy after a rollback goes out over the version the rollback restored,
// and putting it back returns there, never to the version the person left.
test('a rollback after a rollback returns to what was live', () => {
  let v = (version: number): Version => ({
    eid: `v${version}`,
    version,
    at: '',
    files: {},
    worker: '',
    source: null,
  })
  let all = [v(3), v(2), v(1)]
  // Deploy v1, deploy v2, roll back to v1, then deploy v3 over v1.
  let moves = [
    [null, 'v1'],
    ['v1', 'v2'],
    ['v2', 'v1'],
    ['v1', 'v3'],
  ].map(([from, to], i) => ({
    switched: { from, to: to!, source: null, at: `2026-10-01T00:00:0${i}Z` },
  }))
  equal(deployedOver(all, moves, v(3))?.version, 1)
  // Rolled back to v1, v1 itself was first deployed over nothing.
  equal(deployedOver(all, moves, v(1)), undefined)
})
