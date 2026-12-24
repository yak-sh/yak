// What an install copies, how it is pinned and whether it may run out of the
// sandbox, and what an update moves it to.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { copying, next, pinned, reloads, taken, vetted } from './copy-rules.ts'

test('an install takes the files and their build, not the uploads', () => {
  assertEquals(
    Object.keys(taken({
      'index.html': 'a',
      'esbuild/app.js': 'b',
      'blobs/photo.png': 'c',
    })),
    ['index.html', 'esbuild/app.js'],
  )
})

test("a copy's draft becomes the publication", () => {
  let out = copying(
    { 'index.html': 'a', 'esbuild/app.js': 'b' },
    { 'index.html': 'old', 'gone.js': 'g', 'blobs/p.png': 'p' },
  )
  assertEquals(out.changes, [
    { path: 'index.html', sha: 'a' },
    { path: 'esbuild/app.js', sha: 'b' },
    { path: 'gone.js' },
  ])
  assertEquals([out.wrote, out.gone], [['index.html'], ['gone.js']])
})

test('a copy is pinned to its version, and to its sample where it kept one', () => {
  let now = new Date('2026-11-15T00:00:00Z')
  let at = now.toISOString()
  let pin = { of: 'a', version: 3, sandboxed: null, trusted: at }
  assertEquals(pinned('a', 3, false, null, now), { installed: pin })
  assertEquals(pinned('a', 3, false, { seeded: 2 }, now), {
    installed: pin,
    seeded: { at, version: 2 },
  })
  assertEquals(pinned('a', 3, false, { seeded: null }, now).seeded?.version, 3)
  assertEquals(pinned('a', 3, true, null, now).installed, {
    of: 'a',
    version: 3,
    sandboxed: at,
    trusted: null,
  })
})

test('a copy runs out of the sandbox when it was reviewed or the space knows its maker', () => {
  let at = (kin: boolean) => ({ kin, members: new Set(['ann']) })
  let cases: [boolean, string | null, boolean, boolean][] = [
    [false, 'bob', false, false],
    [true, 'bob', false, true],
    [false, 'ann', false, true],
    [false, 'bob', true, true],
    [false, null, false, false],
  ]
  for (let [reviewed, author, kin, out] of cases) {
    assertEquals(vetted({ reviewed, author }, at(kin)), out)
  }
})

test("an unsandboxed copy's update takes the newest vetted release, a sandboxed one the newest", () => {
  let theirs = [1, 2, 3, 4].map((version) => ({ version, ok: version != 4 }))
  let at = (was: number, walled: boolean) =>
    next(theirs, was, 4, walled, (v) => v.ok)
  assertEquals([at(1, false), at(3, false), at(1, true)], [3, null, 4])
  assertEquals(next(theirs, 4, 2, false, (v) => v.ok), 2)
  assertEquals(next(theirs, 3, 4, false, (v) => v.ok), null)
})

test('an update reloads going back or across a release that says so', () => {
  let theirs = [{ version: 2 }, { version: 3, reload: 'required' as const }]
  assertEquals(
    [[1, 2], [2, 3], [3, 4], [3, 1]].map(([was, to]) =>
      reloads(theirs, was, to)
    ),
    [undefined, 'required', undefined, 'required'],
  )
})
