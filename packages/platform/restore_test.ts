import type { Json, RestoredEntry } from '@yaks/backup'
import { omitting } from '@yaks/backup/exclusions'
import { equal, test, throws } from '@yaks/testing'
import { type RestoreTarget, stagePlatform } from './restore.ts'

let entry = (name: string, metadata?: Json, text = '{}'): RestoredEntry => ({
  name,
  metadata,
  count: text.length,
  bytes: text.length,
  body: new Blob([text]).stream(),
})
let at = Date.parse('2026-01-01')
let directory = { kind: 'directory', handle: 'yak/platform' } as const
let accepted = { kind: 'operator', handle: 'space', space: 'space' } as const
let erased = {
  kind: 'app',
  handle: 'moved',
  space: 'space',
  app: 'gone',
} as const
let git = { kind: 'git', handle: 'yak/git' } as const
let stages = (wrong = false) => {
  let marked: string[] = []
  let target: RestoreTarget = {
    reserve: () => Promise.resolve(void marked.push('reserve')),
    store: async ({ kind }, body) => {
      await new Response(body).text()
      marked.push(kind)
    },
    directory: () =>
      Promise.resolve({
        stores: [accepted, erased, git],
        omitVisit: () => false,
        files: {
          all: () => Promise.resolve([]),
          allApps: () => Promise.resolve([]),
          pins: () => Promise.resolve({ sources: [], shas: new Set<string>() }),
          marks: () => Promise.resolve([]),
          visits: () => Promise.resolve([]),
        },
      }),
    vault: async (...[rows, yak]) => {
      await new Response(rows.body).text()
      await new Response(yak.body).text()
      marked.push('vault')
    },
    file: () => {
      throw new Error('no file in this fixture')
    },
    settle: (bucket) => Promise.resolve(void marked.push(bucket)),
    workbench: () => {
      throw new Error('no workbench in this fixture')
    },
    scrub: ({ through }) =>
      Promise.resolve(void marked.push(`scrub ${through}`)),
    heldInGit: () => Promise.resolve(new Set()),
    dropShared: () => Promise.resolve(void marked.push('dropShared')),
  }
  let exclusions = [{ kind: 'app', id: 'gone' }]
  let entries = async function* () {
    yield entry('store/directory/yak/platform', directory)
    yield entry(
      'store/operator/space',
      wrong ? { ...accepted, handle: 'other' } : accepted,
    )
    yield entry('store/app/gone', erased)
    yield entry('store/git/yak/git', git)
    yield entry('vault/rows')
    yield entry('vault/yak')
    yield entry('workbenches/unowned', undefined, '[]')
    for (let bucket of ['blobs', 'model-receipts']) {
      yield entry(
        `files/${bucket}/settled`,
        { bucket, settled: true },
        '{"gone":[],"missing":[]}',
      )
    }
  }
  return {
    marked,
    go: () =>
      stagePlatform({
        inventory: {
          source: 'yaks.app',
          compatibility: 'yaks.app-1',
          format: 2,
          cut: { ledger: 'yak/platform', through: 0, at },
          entries: 9,
          bytes: 100,
          createdAt: new Date(at).toISOString(),
          expiresAt: new Date(at + 86400000).toISOString(),
        },
        exclusions: {
          through: 7,
          addresses: exclusions,
          omits: omitting(exclusions),
        },
        entries: entries(),
      }, target),
  }
}

test('stage only directory-cut handles, leave out erased stores, and scrub after settling', async () => {
  let fixture = stages()
  await fixture.go()
  equal(fixture.marked, [
    'reserve',
    'directory',
    'operator',
    'git',
    'vault',
    'blobs',
    'model-receipts',
    'scrub 7',
    'dropShared',
  ])
})

test('never stage an operator snapshot addressed to a handle other than its directory cut', async () => {
  let fixture = stages(true)
  await throws(fixture.go, 'does not match the directory')
  equal(fixture.marked, ['reserve', 'directory'])
})
