import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { directoryDoc, useDoc } from './directory-vocab.ts'
import { WAKE, wakeRecentStores } from './store-wake.ts'
import { platformDoc } from './vocab.ts'

let vocab = loadVocab([
  pick(platformDoc, ['app', 'space']),
  pick(directoryDoc, ['trashed']),
  useDoc,
])
let dir = graph({ vocab, storage: ram(vocab) })
let live = { eid: mint() }, trashed = { eid: mint() }
let now = Date.parse('2026-12-01T20:00:00Z')
let used = (minutes: number) => ({
  at: new Date(now - minutes * 60_000).toISOString(),
})
let app = (slug: string, minutes: number, space = live, version = 1) => ({
  entity: { eid: mint() },
  app: { slug, space: space.eid, store: `held/${slug}.abc123`, version },
  used: used(minutes),
})
await dir.apply([
  { entity: live, space: { slug: 'renamed' } },
  { entity: trashed, space: { slug: 'trashed' }, trashed: {} },
  app('recent', 8),
  app('newer', 3),
  app('idle', 61),
  app('draft', 1, live, 0),
  { ...app('trashed-app', 1), trashed: {} },
  app('trashed-space', 1, trashed),
], { trusted: true })

test('deploy wakes released Stores in order of recent use', async () => {
  let calls: unknown[] = []
  let errors: unknown[] = []
  await wakeRecentStores(
    {
      idFromName: (name) => name,
      get: (name) => ({
        fetch: (request) => {
          calls.push([
            name,
            new URL(request.url).pathname,
            request.headers.get('x-store'),
            request.headers.has('x-yak-person'),
          ])
          return Promise.resolve(new Response(null, { status: 204 }))
        },
      }),
    },
    (q) => dir.read(q),
    (error) => errors.push(error),
    now,
  )
  equal(calls, [
    ['held/newer.abc123', WAKE, 'held/newer.abc123', false],
    ['held/recent.abc123', WAKE, 'held/recent.abc123', false],
  ])
  equal(errors, [])
})
