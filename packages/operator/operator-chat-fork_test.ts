import { assertEquals } from '@std/assert'
import type { Comp } from '@yaks/graph'
import { harness } from '@yaks/harness/testing'
import { INHERITED, textOf, transcript } from '@yaks/session'
import { test } from '@yaks/testing'
import { chatFork } from './operator-chat-fork.ts'

let { fork, inherited, input, ask, call, activeFork, known } =
  await (async () => {
    let h = await harness()
    try {
      let root = crypto.randomUUID(), child = crypto.randomUUID()
      let input = crypto.randomUUID(),
        ask = crypto.randomUUID(),
        call = crypto.randomUUID()
      await h.g.apply([
        { entity: { eid: root }, session: { id: root } },
        { entity: { eid: child }, session: { id: child } },
        {
          entity: { eid: input },
          entry: { session: root },
          content: { body: 'Known context' },
          notice: {},
        },
        {
          entity: { eid: ask },
          entry: { session: root },
          ask: { through: input },
        },
        {
          entity: { eid: call },
          entry: { session: root },
          call: { source: ask },
        },
      ], { trusted: true })
      let fork = await chatFork(h.g, root, child)
      await h.g.apply(fork, { trusted: true })
      let inherited = await transcript(h.g, child)

      let activeRoot = crypto.randomUUID(), activeChild = crypto.randomUUID()
      let known = crypto.randomUUID(),
        asking = crypto.randomUUID(),
        partial = crypto.randomUUID()
      await h.g.apply([
        { entity: { eid: activeRoot }, session: { id: activeRoot } },
        { entity: { eid: activeChild }, session: { id: activeChild } },
        {
          entity: { eid: known },
          entry: { session: activeRoot },
          content: { body: 'Stable context' },
          notice: {},
        },
        {
          entity: { eid: asking },
          entry: { session: activeRoot },
          ask: { through: known },
          attempt: { by: activeRoot },
        },
        {
          entity: { eid: partial },
          entry: { session: activeRoot },
          output: { source: asking },
          content: { body: 'Unfinished answer' },
        },
      ], { trusted: true })
      let activeFork = await chatFork(h.g, activeRoot, activeChild)

      return { fork, inherited, input, ask, call, activeFork, known }
    } finally {
      await h.close()
    }
  })()

test('a chat fork excludes an unanswered parent tool turn', () => {
  assertEquals((fork.find((b) => b.fork)!.fork as Comp).from, input)
  assertEquals(
    inherited.some((b) => b.entity.eid == ask || b.entity.eid == call),
    false,
  )
})

test('a chat fork is told the replies above it are its parent session’s', () => {
  assertEquals(fork.some((b) => textOf(b).includes(INHERITED)), true)
})

test('a chat fork excludes an in-flight response and its partial output', () => {
  assertEquals((activeFork.find((b) => b.fork)!.fork as Comp).from, known)
})
