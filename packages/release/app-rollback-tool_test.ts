// What putting an app back answers, from the kept releases alone.
import { ok, test, throws } from '@yaks/testing'
import type { AppWork } from './app-tools.ts'
import type { Reach } from '@yaks/platform/tool-reach'
import { rollback } from './app-rollback-tool.ts'

let v = (version: number, files: Record<string, string>) => ({
  eid: `v${version}`,
  version,
  at: `2026-10-0${version}`,
  files,
  source: null,
})
let first = v(1, { 'index.html': 'a' })
let second = v(2, { 'index.html': 'b', 'broken.js': 'c' })

let back = (args: Record<string, unknown>) => {
  let reach = {
    app: () =>
      Promise.resolve({
        space: { slug: 'ada' },
        app: { eid: 'a', slug: 'recipes', version: 2 },
      }),
  } as unknown as Reach
  let work = {
    site: {},
    directory: {
      deployIndex: () => Promise.resolve([second, first]),
      switches: () => Promise.resolve([]),
      deploysAt: () =>
        Promise.resolve(new Map([first, second].map((v) => [v.eid, v]))),
    },
    releases: {
      activate: (_at: unknown, to: { version: number }) =>
        Promise.resolve({ version: to.version, said: '' }),
      source: (v: { files: unknown }) => Promise.resolve(v.files),
    },
  } as unknown as AppWork
  return rollback(reach, work, args)
}

test('putting an app back says what is live, what changed and the way back', async () => {
  let { text = '' } = await back({ version: 1 })
  match(
    text.split('\\n')[0].startsWith('put ada/recipes back to v1, live now'),
    true,
  )
  ok(text.includes('changed index.html, removed broken.js'), text)
  ok(text.includes('version: 2) brings it back'), text)
})

test('a version that is not kept is refused with those that are', async () => {
  await throws(
    () => back({ version: 9 }),
    'no v9 of ada/recipes — it keeps v2, v1',
  )
})
