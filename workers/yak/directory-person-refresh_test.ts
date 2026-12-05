import { test, until } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { mint } from '@yaks/graph'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { pickedOf, SIDE_SPACES } from '@yaks/platform/side-rows'
import { updateOffers } from '@yaks/platform/update-rows'
import { installPair, made } from '../../packages/workerd/testing.ts'
import { Store } from './graph.ts'
import { KERNEL } from './meta.ts'
import { state } from './testing.ts'

test('directory refreshes share seat reads across tabs and keep each person’s current spaces', async () => {
  let undo = installPair()
  let ctx = state(PLATFORM_STORE)
  using _db = ctx.storage
  try {
    let store = new Store(ctx)
    let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
    let reads = 0
    ctx.storage.sql.exec = (query, ...bindings) => {
      if (
        query.includes('as "member.space"') && query.includes('as "space.slug"')
      ) {
        reads++
      }
      return exec(query, ...bindings)
    }
    let headers = { ...KERNEL, 'x-store': PLATFORM_STORE }
    let apply = async (rows: unknown[]) => {
      let answer = await store.fetch(
        new Request('http://store/apply', {
          method: 'POST',
          headers,
          body: JSON.stringify(rows),
        }),
      )
      assertEquals(answer.status, 200, await answer.text())
      await ctx.settled()
    }
    let seats = ['ada', 'bea'].map((slug) => ({
      slug,
      person: mint(),
      space: mint(),
      seat: mint(),
    }))
    let [ada, bea] = seats
    await apply([
      ...seats.flatMap(({ slug, person, space, seat }) => [
        {
          entity: { eid: person },
          person: {},
          doc: { title: slug },
          email: { address: `${slug}@example.com` },
        },
        {
          entity: { eid: space },
          space: { slug, store: slug },
          doc: { title: slug },
        },
        { entity: { eid: seat }, member: { person, space, role: 'owner' } },
      ]),
      {
        entity: { eid: mint() },
        member: { person: ada.person, space: bea.space, role: 'editor' },
      },
    ])
    let tab = async (person: string) => {
      let answer = await store.fetch(
        new Request('http://store/person/ws', {
          headers: { ...headers, 'x-yak-person': person, upgrade: 'websocket' },
        }),
      )
      assertEquals(answer.status, 101, await answer.text())
      let ws = made.at(-1)![1]
      await store.webSocketMessage(
        ws,
        JSON.stringify({ subscribe: SIDE_SPACES, id: 'spaces' }),
      )
      await until(() => ws.sent.some((frame) => frame.id == 'spaces'))
      return ws
    }
    let tabs = []
    for (let { slug, person } of seats) {
      for (let i = 0; i < 3; i++) tabs.push({ slug, ws: await tab(person) })
    }
    for (let title of ['New title', 'Newest title']) {
      reads = 0
      for (let { ws } of tabs) ws.sent.splice(0)
      await apply([{ entity: { eid: seats[0].space }, doc: { title } }])
      assertEquals(reads, 2)
      for (let { slug, ws } of tabs) {
        let frame = ws.sent.find((f) => f.id == 'spaces')
        if (slug == 'bea') {
          assertEquals(frame, undefined)
        } else {
          assert(frame?.bundles)
          assertEquals(
            pickedOf(frame.bundles).map(({ slug, title, owner }) => [
              slug,
              title,
              owner,
            ]),
            [['ada', title, true], ['bea', 'bea', false]],
          )
        }
      }
    }

    reads = 0
    for (let { ws } of tabs) ws.sent.splice(0)
    store = new Store(ctx)
    let route = await store.fetch(
      new Request('http://store/query?q=.space', {
        headers,
      }),
    )
    assertEquals(route.status, 200)
    await route.json()
    await ctx.settled()
    await until(() =>
      tabs.every(({ ws }) => ws.sent.some((frame) => frame.id == 'spaces'))
    )
    assertEquals(reads, 2)
    for (let { slug, ws } of tabs) {
      let frame = ws.sent.find((f) => f.id == 'spaces')
      assert(frame?.bundles)
      assertEquals(
        pickedOf(frame.bundles).map(({ slug, owner }) => [slug, owner]),
        slug == 'ada' ? [['ada', true], ['bea', false]] : [['bea', true]],
      )
    }
  } finally {
    undo()
  }
})

test('a burst of directory writes asks a person’s Updates again twice at most', async () => {
  let undo = installPair()
  let ctx = state(PLATFORM_STORE)
  using _db = ctx.storage
  try {
    let store = new Store(ctx)
    let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
    // A read of a person's messages (friends.ts `messagesOf`), by the
    // column `knock.from` is stored in.
    let reads = 0
    ctx.storage.sql.exec = (query, ...bindings) => {
      if (
        query.includes('b58f0785-17c1-4955-b9e7-7f8cf843aa4a') &&
        query.includes('order by')
      ) reads++
      return exec(query, ...bindings)
    }
    let headers = { ...KERNEL, 'x-store': PLATFORM_STORE }
    let apply = async (rows: unknown[]) => {
      let answer = await store.fetch(
        new Request('http://store/apply', {
          method: 'POST',
          headers,
          body: JSON.stringify(rows),
        }),
      )
      assertEquals(answer.status, 200, await answer.text())
    }
    let [ada, bo, space] = [mint(), mint(), mint()]
    await apply([
      { entity: { eid: ada }, person: {}, doc: { title: 'Ada' } },
      { entity: { eid: bo }, person: {}, doc: { title: 'Bo' } },
      { entity: { eid: space }, space: { slug: 'ada', store: 'ada' } },
      {
        entity: { eid: mint() },
        member: { person: ada, space, role: 'owner', own: true },
      },
    ])
    await ctx.settled()
    let answer = await store.fetch(
      new Request('http://store/person/ws', {
        headers: { ...headers, 'x-yak-person': ada, upgrade: 'websocket' },
      }),
    )
    assertEquals(answer.status, 101, await answer.text())
    let ws = made.at(-1)![1]
    await store.webSocketMessage(
      ws,
      JSON.stringify({ subscribe: updateOffers(space), id: 'offers' }),
    )
    await until(() => ws.sent.some((frame) => frame.id == 'offers'))
    reads = 0
    await Promise.all(Array.from({ length: 8 }, (_, i) =>
      apply([{
        entity: { eid: mint() },
        knock: { target: ada, from: bo },
        doc: { body: `hello ${i}` },
      }])))
    await ctx.settled()
    assert(reads > 0 && reads <= 2, `${reads} reads of Ada's messages`)
  } finally {
    undo()
  }
})
