// A preview link's end goes, and a link nobody should find open again is
// deleted.
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { platformDoc } from '@yaks/platform/vocab'
import previewDoc from '../../packages/platform/vocab/preview.vocab.json' with {
  type: 'json',
}
import { previewUntilRule } from './preview-link-move.ts'

test('every link that still shows something opens for good, and a lapsed one never reopens private rows', async () => {
  let vocab = loadVocab([
    kernelDoc,
    platformDoc,
    previewDoc as VocabDoc,
    previewUntilRule.source!,
  ])
  let g = graph({ vocab, storage: ram(vocab) })
  let app = (eid: string, access: string) => ({
    entity: { eid },
    app: { slug: eid, space: 'space', access },
  })
  let past = '2026-12-15T00:00:00.000Z', ahead = '2026-12-23T12:00:00.000Z'
  let link = (eid: string, app: string, shows: object, until: string) => ({
    entity: { eid },
    preview_link: { code: eid, app, space: 'space', ...shows, until },
  })
  await g.apply([
    { entity: { eid: 'space' }, space: { slug: 'ada' } },
    app('site', 'public'),
    app('diary', 'private'),
    { entity: { eid: 'open' }, app_draft: { app: 'diary' } },
    // The released draft's row, which its release deletes below.
    { entity: { eid: 'done' }, app_draft: { app: 'diary' } },
    {
      entity: { eid: 'v1' },
      deploy: { app: 'diary', version: 1, draft: 'done' },
    },
    link('open-lapsed', 'diary', { draft: 'open' }, past),
    link('private-lapsed', 'diary', { draft: 'done' }, past),
    link('private-current', 'diary', { draft: 'done' }, ahead),
    link('public-lapsed', 'site', { draft: 'done' }, past),
    link('version-lapsed', 'site', { version: 1 }, past),
    link('discarded', 'site', { draft: 'gone' }, ahead),
  ], { trusted: true, stamp: false })
  await g.apply([{ entity: { eid: 'done' }, $delete: true }], {
    trusted: true,
  })
  let moving = async () => {
    let rows = await g.read(previewUntilRule.find)
    let read = (q: Parameters<typeof g.read>[0]) => g.read(q) as Bundle[]
    await g.apply(rows.flatMap((r) => previewUntilRule.move(r, read)), {
      trusted: true,
    })
    return rows.length
  }
  equal([await moving(), await moving()], [6, 0])
  let left = await g.read(line`.preview_link&.order=entity.eid`)
  equal(left.map((b) => b.entity.eid), [
    'open-lapsed',
    'private-current',
    'public-lapsed',
    'version-lapsed',
  ])
})
