// A bundle's frame names its source through the map its module shipped with;
// a version with no maps says why, and its frames stay as thrown.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { type Bundles, unbundledRow } from './bundled.ts'

// Column 11 of line 1 was built from line 3, column 5 of packages/a.ts.
let map = {
  version: 3,
  sources: ['packages/a.ts'],
  names: [],
  mappings: 'AAAA,UAEI',
}
let row = (version: string): Bundle => ({
  entity: { eid: 'occurrence' },
  error: { tags: { script: 'yak-store', version } },
  exception: {
    frames: [
      { file: 'chunk-A.js', line: 1, column: 11, function: 'f' },
      { file: 'elsewhere.js', line: 1, column: 1 },
    ],
  },
})
let bundles: Bundles = (_script, version) =>
  Promise.resolve(
    version == 'v1'
      ? { maps: { 'chunk-A.js': map }, sha: 'abc' }
      : version == 'v2'
      ? { missing: 'no maps kept for yak-store at def' }
      : Promise.reject(Error('offline')),
  )

test('a kept version maps its frames to their sources at its commit', async () =>
  equal((await unbundledRow(row('v1'), bundles)).exception, {
    frames: [
      {
        file: 'chunk-A.js',
        line: 1,
        column: 11,
        function: 'f',
        source: 'packages/a.ts:3:5',
      },
      { file: 'elsewhere.js', line: 1, column: 1 },
    ],
    sources: 'abc',
  }))

test('a version with no maps, or none read, says why', async () => {
  for (
    let [version, why] of [
      ['v2', 'no maps kept for yak-store at def'],
      ['v3', 'unread: offline'],
    ]
  ) {
    let x = (await unbundledRow(row(version), bundles)).exception as Bundle
    equal([x.maps, (x.frames as unknown[]).length], [why, 2])
  }
})
