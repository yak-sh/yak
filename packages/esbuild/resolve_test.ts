import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { resolved } from './resolve.ts'

// A registry of one version of each package, by what it depends on.
let serving =
  (needs: Record<string, string[]>) => (url: string | URL | Request) =>
    Promise.resolve(Response.json({
      'dist-tags': { latest: '1.0.0' },
      versions: {
        '1.0.0': {
          dependencies: Object.fromEntries(
            needs[String(url).split('/').pop()!].map((
              name,
            ) => [name, '^1.0.0']),
          ),
        },
      },
    }))

let pinned = async (want: string[], needs: Record<string, string[]>) => {
  let { pins, warnings } = await resolved(
    Object.fromEntries(want.map((name) => [name, '^1.0.0'])),
    serving(needs) as typeof fetch,
    'https://registry.test',
  )
  assertEquals(warnings, [])
  return Object.keys(pins).sort()
}

// As mlly and pkg-types do, under mermaid 11.6.0.
test('packages that depend on each other are pinned, with what they need', async () => {
  assertEquals(
    await pinned(['app'], { app: ['a'], a: ['b'], b: ['a', 'c'], c: [] }),
    ['a', 'app', 'b', 'c'],
  )
})

test('a loop asked for from both ends is pinned', async () => {
  assertEquals(
    await pinned(['a', 'b'], { a: ['b'], b: ['a', 'c'], c: [] }),
    ['a', 'b', 'c'],
  )
})
