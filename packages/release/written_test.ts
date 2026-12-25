// Whose words a read of an app's files answers (written.ts `fromOutside`).
import { equal, test } from '@yaks/testing'
import { fromOutside, type Provenance } from './written.ts'

let files = { 'index.html': 'a' }
let row = (by: string, sha = 'a') => ({ path: 'index.html', sha, by })
let at = (when: string) => [{ at: when }]
let of = (more: Partial<Provenance> = {}): Provenance => ({
  person: 'owner',
  members: ['owner', 'editor'],
  rows: [row('editor')],
  space: 'ours',
  ...more,
})
let copied = of({
  rows: [],
  source: {
    space: 'theirs',
    releases: [{ files: { 'index.html': 'a' }, at: '2026-01-01' }],
  },
})

test("a read of files the space's members wrote is their own", () =>
  equal(fromOutside(of(), files, at('2026-01-01')), false))

test('a file a stranger wrote is heard', () =>
  equal(fromOutside(of({ rows: [row('stranger')] }), files), true))

test("a copy's publisher's files and release words are heard, not a member's own", () => {
  equal(fromOutside(copied, files), true)
  equal(fromOutside(copied, {}, at('2026-02-01')), true)
  let mine = of({ ...copied, rows: [row('owner', 'b')] })
  equal(fromOutside(mine, { 'index.html': 'b' }), false)
})

test("a copy of the space's own app is its own", () => {
  let again = of({ ...copied, space: 'theirs' })
  equal(fromOutside(again, files, at('2026-02-01')), false)
})

test("a given app's files and release words from before it came are heard", () => {
  let given = of({ rows: [], given: '2026-02-01' })
  equal(fromOutside(given, files), true)
  equal(fromOutside(given, {}, at('2026-01-01')), true)
  equal(fromOutside(given, {}, at('2026-03-01')), false)
})

test('the admin hears every read of a space they hold no seat in', () => {
  let admin = { person: 'admin', administrative: true }
  equal(fromOutside(of(admin), files), true)
  equal(
    fromOutside(of({ ...admin, members: ['admin', 'editor'] }), files),
    false,
  )
})
