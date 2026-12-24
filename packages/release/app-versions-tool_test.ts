// The release list a person reads, from the rows alone.
import { equal, test } from '@yaks/testing'
import type { AppWork } from './app-tools.ts'
import type { Reach } from '@yaks/platform/tool-reach'
import { versions } from './app-versions-tool.ts'

let v = (version: number, files: Record<string, string>) => ({
  eid: `v${version}`,
  version,
  at: `2026-10-0${version}`,
  files,
  source: null,
})
let first = v(1, { 'index.html': 'a' })
let second = v(2, { 'index.html': 'b', 'broken.js': 'c' })
let move = (from: string | null, to: string, day: number, by?: string) => ({
  switched: { from, to, source: null, at: `2026-10-0${day}`, by },
})

let listed = async (live: number, all: unknown[], moves: unknown[]) => {
  let reach = {
    app: () =>
      Promise.resolve({
        space: { slug: 'ada' },
        app: { slug: 'recipes', version: live },
      }),
  } as unknown as Reach
  let work = {
    person: 'ada',
    directory: {
      deployIndex: () => Promise.resolve(all),
      switches: () => Promise.resolve(moves),
      deploysAt: () =>
        Promise.resolve(new Map([first, second].map((v) => [v.eid, v]))),
      writers: () => Promise.resolve(new Map([['ada', 'Ada']])),
    },
  } as unknown as AppWork
  return (await versions(reach, work, {})).text.split('\n')
}

test('a rolled back app lists every release, the older one live, and who moved it', async () => {
  equal(
    await listed(1, [second, first], [
      move(null, 'v1', 1),
      move('v1', 'v2', 2),
      move('v2', 'v1', 3, 'ada'),
    ]),
    [
      'ada/recipes: 2 versions',
      '- v2 2026-10-02 — added broken.js, changed index.html',
      '- v1 (live) 2026-10-01 — 1 file',
      '- moved v2 → v1 2026-10-03 by you',
      '- moved v1 → v2 2026-10-02',
      '- moved undeployed → v1 2026-10-01',
    ],
  )
})

test('an app never deployed says so', async () => {
  equal(await listed(0, [], []), ['ada/recipes has not been deployed'])
})
