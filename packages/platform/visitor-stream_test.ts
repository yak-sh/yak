// Follow a reply as the model's text is saved, then reconnect after it ends.
import { subscriptions } from '@yaks/api'
import { doorOf } from '@yaks/durable-object/door'
import { graph } from '@yaks/graph'
import { jsonFrames } from '@yaks/model/sse'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import type { Chat } from '@yaks/ux/conversation'
import { pages } from '../session/testing.ts'
import { streamChat, visitorStream } from './visitor-stream.ts'

test('a visitor sees only their lines, through partial replies and reconnects', async () => {
  let g = graph({ storage: ram(pages), vocab: pages })
  let subs = subscriptions(g)
  let door = doorOf((request) => Promise.resolve(streamChat(request, subs)))
  let follow = async (signal?: AbortSignal) => {
    let response = await visitorStream(door, 'mine', 'private', 'Tutor', signal)
    let frames = jsonFrames(response.body!, (_, why) => Error(why))
    return async () => {
      let chat = (await frames.next()).value as Chat | undefined
      return chat && [chat.busy, ...chat.lines.map((line) => line.text)]
    }
  }
  let write = (rows: Parameters<typeof g.apply>[0]) =>
    g.apply(rows, { trusted: true })
  let empty = await follow()
  equal(await empty(), [false])
  equal(await empty(), undefined)
  await write([
    { entity: { eid: 'mine' }, session: {} },
    { entity: { eid: 'theirs' }, session: {} },
    {
      entity: { eid: 'question' },
      entry: { session: 'mine', seq: 1 },
      content: { body: 'Hi' },
    },
    {
      entity: { eid: 'other' },
      entry: { session: 'theirs', seq: 1 },
      content: { body: 'Private' },
    },
  ])
  let stop = new AbortController()
  let first = await follow(stop.signal)
  equal(await first(), [true, 'Hi'])
  stop.abort()
  equal(await first(), undefined)

  let next = await follow()
  equal(await next(), [true, 'Hi'])
  await write([
    {
      entity: { eid: 'ask' },
      entry: { session: 'mine', seq: 2 },
      ask: { through: 'question' },
      attempt: { by: 'mine' },
    },
    {
      entity: { eid: 'reply' },
      entry: { session: 'mine', seq: 3 },
      content: { body: 'Hello' },
      output: { source: 'ask' },
    },
  ])
  equal(await next(), [true, 'Hi', 'Hello'])
  await write([
    { entity: { eid: 'ask' }, attempt: { by: null } },
    { entity: { eid: 'reply' }, content: { body: 'Hello there' } },
  ])
  equal(await next(), [false, 'Hi', 'Hello there'])
  equal(await next(), undefined)
  let again = await follow()
  equal(await again(), [false, 'Hi', 'Hello there'])
  equal(await again(), undefined)
  subs.stop()
})
