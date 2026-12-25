// What a hearing leaves on its recording when its provider fails.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { hearWhole } from './hearing.ts'
import { SpeechError } from './mod.ts'

test('a provider that failed for now is asked again, one that answered never', async () => {
  let row: Bundle = {
    entity: { eid: 'r' },
    attachment: { blob: 'sha' },
    hearing: { at: '2026-12-01T00:00:00Z' },
  }
  let g = {
    get: () => Promise.resolve([row]),
    read: () => Promise.resolve([]),
    apply: (bundles: Bundle[]) => {
      for (let { entity, $was: _, ...comps } of bundles) {
        if (entity.eid != 'r') continue
        for (let [name, comp] of Object.entries(comps)) {
          row = {
            ...row,
            [name]: comp && { ...row[name] as Comp, ...comp as Comp },
          }
        }
      }
      return Promise.resolve(bundles)
    },
  } as unknown as Graph
  let asked = 0
  let run = () =>
    hearWhole(g, () => {
      equal(!!(row.hearing as Comp).tried, true)
      if (!asked++) return Promise.reject(new SpeechError('busy', 503))
      return Promise.resolve({ turns: [], seconds: 1, speakers: false })
    }, 'r')
  equal(await run().catch((e) => (e as Error).message), 'busy')
  equal((row.hearing as Comp).tried, null)
  await run()
  await run()
  equal([asked, !!row.heard], [2, true])
})
