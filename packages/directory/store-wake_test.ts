import { children } from '@yaks/durable-object/children'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { clock, equal, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { directoryDoc, useDoc } from './directory-vocab.ts'
import {
  DEADLINE,
  WAKE,
  wakeRecentStores,
  wakeStore,
  WHOLE,
} from './store-wake.ts'
import { platformDoc } from '@yaks/platform/vocab'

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
    children({
      binding: {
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
    }),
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

test('a wake whose Store never answers cancels that hop and tries a fresh stub', async () => {
  let time = clock(), errors: unknown[] = [], signals: AbortSignal[] = []
  let stubs = 0, deadlines: (string | null)[] = []
  let binding = {
    idFromName: (name: string) => name,
    get: () => {
      let stub = ++stubs
      return {
        fetch: ({ signal, headers }: Request) => {
          signals.push(signal)
          deadlines.push(headers.get(DEADLINE))
          return stub == 1
            ? new Promise<Response>((_, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason))
            })
            : Promise.resolve(new Response(null, { status: 204 }))
        },
      }
    },
  }
  let ns = children({ binding })
  let wake = () =>
    wakeStore(ns, 'held/app', (e) => errors.push(e), time.now(), time)
  let first = wake()
  await time.advance(4_999)
  await wake()
  equal(signals.length, 1)
  await time.advance(1)
  await first
  equal([signals.length, signals[0].aborted, errors, time.pending()], [
    2,
    true,
    [],
    0,
  ])
  // Only the fresh stub's wait names its deadline, so a Store that holds it
  // says what held it; the first wait lapses by design while a Store starts.
  equal(deadlines, [null, String(5_000 + 20_000)])
})

test('one 504 wake is sent again and persistent 504s are reported once', async () => {
  let statuses = [504, 504, 504, 204], errors: string[] = []
  let binding = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: () =>
        Promise.resolve(new Response(null, { status: statuses.shift() })),
    }),
  }
  let ns = children({ binding })
  let wake = () =>
    wakeStore(ns, 'held/app', (e) => errors.push((e as Error).message))
  await wake()
  await wake()
  equal([statuses, errors], [[], ['Store wake answered 504']])
})

test('a whole wake asks for the full start and is not held back by a page wake', async () => {
  let asked: (string | null)[] = []
  let binding = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (request: Request) => {
        asked.push(request.headers.get(WHOLE))
        return Promise.resolve(new Response(null, { status: 204 }))
      },
    }),
  }
  let ns = children({ binding })
  let at = Date.now()
  await wakeStore(ns, 'held/forms', () => {}, at)
  await wakeStore(ns, 'held/forms', () => {}, at, undefined, { whole: true })
  await wakeStore(ns, 'held/forms', () => {}, at, undefined, { whole: true })
  equal(asked, [null, '1'])
})
