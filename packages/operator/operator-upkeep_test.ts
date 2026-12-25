import { equal, ok, test } from '@yaks/testing'
import { ATTACHMENTS } from './attachment-move.ts'
import { REQUESTS } from './operator-request-move.ts'
import { SESSIONS } from './operator-session-move.ts'
import { SUMMARIES } from './operator-summary-move.ts'
import type { OperatorStore } from './operator-store.ts'
import { type Lent, opening, upkeep } from './operator-upkeep.ts'
import { operatorMemory } from './testing.ts'

let lent: Lent = {
  at: () => Promise.resolve(null),
  owner: () => Promise.resolve(undefined),
  personAt: () => Promise.resolve(null),
  directory: () => Promise.reject(new Error('no directory')),
  give: () => Promise.resolve(() => Promise.resolve(true)),
  objects: {
    head: () => Promise.resolve(null),
    list: () => Promise.resolve({ objects: [], truncated: false }),
  },
  attached: () => Promise.resolve(null),
  bookmark: () => Promise.resolve('here'),
}

let kept = () => {
  let held = new Map<string, string>()
  let marks = {
    get: (k: string) => held.get(k),
    set: (k: string, v: string) => void held.set(k, v),
    del: (k: string) => void held.delete(k),
  } as NonNullable<OperatorStore['marks']>
  return { store: { ...operatorMemory(), marks }, held }
}

let waits = kept()
test('a pass over older files waits for the attachment pass, then finishes', async () => {
  let works = upkeep(waits.store, lent)
  ok(await works.sessions(0) != null)
  equal(waits.held.get(SESSIONS), undefined)
  while (await works.attachments(0) != null);
  equal(waits.held.get(ATTACHMENTS), 'done')
  equal([await works.sessions(0), await works.requests(0)], [null, null])
  equal([waits.held.get(SESSIONS), waits.held.get(REQUESTS)], ['done', 'done'])
})

let opens = kept()
test('opening names summaries, and leaves the passes that wait on files', async () => {
  await opening(opens.store)
  equal(opens.held.get(SUMMARIES), 'done')
  equal(opens.held.get(SESSIONS), undefined)
  opens.held.set(ATTACHMENTS, 'done')
  await opening(opens.store)
  equal([opens.held.get(SESSIONS), opens.held.get(REQUESTS)], ['done', 'done'])
})

let stopped = kept()
test('a store past its share of rows is left as it is until its window ends', async () => {
  let store = { ...stopped.store, waiting: () => 5000 }
  await opening(store)
  ok(Number(await upkeep(store, lent).attachments(0)) > Date.now())
  equal(stopped.held.size, 0)
})
