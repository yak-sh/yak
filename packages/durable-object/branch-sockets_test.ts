import { equal, test } from '@yaks/testing'
import { branchOfSocket, socketsOn } from './branch-sockets.ts'
import type { Wire } from './sockets.ts'
import { durable } from './testing.ts'

let socket = (readyState = 1): Wire => {
  let held: unknown = { peer: 'test' }
  return {
    readyState,
    send() {},
    deserializeAttachment: () => held,
    serializeAttachment: (value) => held = value,
  }
}

let storage = durable()

test('branch sockets are listed separately and remember their branch on close', () => {
  let held = new Map<Wire, string[]>()
  let ctx = {
    storage,
    acceptWebSocket: (ws: Wire, tags: string[] = []) => held.set(ws, tags),
    getWebSockets: (tag?: string) =>
      [...held.keys()].filter((ws) => !tag || held.get(ws)?.includes(tag)),
    getTags: (ws: Wire) => held.get(ws) ?? [],
  }
  let main = socketsOn(ctx, null), branch = socketsOn(ctx, 12)
  let page = socket(), draft = socket(3), legacy = socket()
  main.acceptWebSocket(page)
  branch.acceptWebSocket(draft, ['peer'])
  ctx.acceptWebSocket(legacy, ['branch:12'])
  equal(main.getWebSockets(), [page])
  equal(branch.getWebSockets(), [draft, legacy])
  equal(draft.deserializeAttachment(), { peer: 'test', branch: 12 })
  held.delete(draft)
  equal(branchOfSocket(ctx, draft), 12)
})
