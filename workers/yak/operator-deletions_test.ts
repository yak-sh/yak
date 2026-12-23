/// <reference lib="deno.ns" />
// A write to the Operator's own graph names the deleted rows its person reads,
// and counts the rest.

import { SUMMARIES } from '@yaks/platform/operator-summary-move'
import { assertEquals } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import { seenBy } from '@yaks/platform/operator-access'
import { test } from '@yaks/testing'
import { operatorMemory } from './operator-testing.ts'

let [ada, bo] = [crypto.randomUUID(), crypto.randomUUID()]

// A shared note with Bo's reminder on it, his alone and gone with it, deleted
// by Ada from a store whose older moves are `done`, or are not.
let drop = async (done: boolean, check = false) => {
  let { g } = operatorMemory()
  let note = crypto.randomUUID()
  await g.apply([
    { entity: { eid: ada }, person: {} },
    { entity: { eid: bo }, person: {} },
    { entity: { eid: note }, doc: { title: 'Shared' } },
    {
      entity: { eid: crypto.randomUUID() },
      comment: { target: note },
      wake: { for: bo, at: '2030-01-01T00:00:00Z' },
    },
  ], { trusted: true })
  // Its summaries are named as a store opens, before anyone reads it.
  let marks = {
    get: (mark: string) => done || mark == SUMMARIES ? 'done' : undefined,
  }
  let told = await seenBy({ g, marks }, { person: ada, member: true }).apply(
    [{ entity: { eid: note }, $delete: true }],
    { check },
  )
  return {
    said: told.map((b: Bundle) => [
      b.entity.eid,
      (b.content as Comp | undefined)?.body ?? !!b.tombstone,
    ]),
    want: [
      [note, true],
      ['$unread', '1 more deleted row is not listed: you may not read it.'],
    ],
  }
}

for (
  let [name, done, check] of [
    ['a delete', true, false],
    ['a rehearsed delete', true, true],
    ['a delete in a store mid-move', false, false],
  ] as const
) {
  let { said, want } = await drop(done, check)
  test(`${name} counts the rows its person may not read`, () => {
    assertEquals(said, want)
  })
}
