/// <reference lib="deno.ns" />
// A write's answer names the deleted rows its caller may read, and counts the
// rest in the `x-yak-unread` header.

import { assertEquals } from '@std/assert'
import { type Bundle, graph, mint, type Plugin } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { absent, and } from '@yaks/query/core'
import { test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { applier } from './doors.ts'
import { UNREAD } from './headers.ts'
import { post } from './testing.ts'

let vocab = loadVocab({
  $defs: {
    note: {
      component: true,
      type: 'object',
      properties: {
        on: { type: 'string', ref: 'entity', death: 'cascade' },
      },
    },
    secret: { component: true, type: 'object', properties: {} },
  },
})

// `guest` reads no row wearing `secret`.
let hiding: Plugin = {
  name: 'hiding',
  scope: ({ opts }) =>
    opts.person == 'guest' ? { entity: and(absent('secret')) } : undefined,
}

let setup = async () => {
  let g = graph({ vocab, storage: ram(vocab), plugins: [hiding] })
  let [top, open, shut] = [mint(), mint(), mint()]
  await g.apply([
    { entity: { eid: top }, note: {} },
    { entity: { eid: open }, note: { on: top } },
    { entity: { eid: shut }, note: { on: top }, secret: {} },
  ])
  let told = async (who: string, path = '/apply') => {
    let door = applier({ graph: g, read: () => ({ person: who }) })
    let r = await door.apply(
      post(path, [{ entity: { eid: top }, $delete: true }]),
    )
    let gone = (await r.json() as Bundle[]).filter((b) => b.tombstone)
    return [gone.map((b) => b.entity.eid).sort(), r.headers.get(UNREAD)]
  }
  return { told, all: [top, open, shut].sort(), seen: [top, open].sort() }
}

for (let path of ['/apply', '/apply?check=1']) {
  let { told, seen } = await setup()
  test(`${path} counts the deleted rows its caller may not read`, async () => {
    assertEquals(await told('guest', path), [seen, '1'])
  })
}

let whole = await setup()

test('a caller who reads everything is told every deleted row', async () => {
  assertEquals(await whole.told('owner'), [whole.all, null])
})
