import { KIND } from '@yaks/durable-object/kind'
import { test, until } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { mint } from '@yaks/graph'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { pickedOf, SIDE_SPACES } from '@yaks/dashboard/side-rows'
import { updateOffers } from '@yaks/dashboard/offer-rows'
import { installPair, made } from '../../packages/workerd/testing.ts'
import { Store } from './graph.ts'
import { KERNEL } from '@yaks/store/meta'
import { state } from './testing.ts'

// The selection for one person's seats and the spaces those seats name.
let seats = (query: string) =>
  query.includes(' union all ') &&
  query.split('"member"."person" = (select').length == 3

// A directory Store counting the statements `counted` picks, with its write
// door, a person's socket watching `line`, and a restart.
let directory = async (
  counted: (query: string) => boolean,
  run: (at: ReturnType<typeof opened>) => Promise<void>,
) => {
  let undo = installPair()
  let ctx = state(PLATFORM_STORE)
  using _db = ctx.storage
  try {
    await run(opened(ctx, counted))
  } finally {
    undo()
  }
}

let opened = (
  ctx: ReturnType<typeof state>,
  counted: (query: string) => boolean,
) => {
  let store = new Store(ctx)
  let exec = ctx.storage.sql.exec.bind(ctx.storage.sql)
  let at = {
    ctx,
    reads: 0,
    restart: () => void (store = new Store(ctx)),
    fetch: (request: Request) => store.fetch(request),
    apply: async (rows: unknown[], settle = true) => {
      let answer = await store.fetch(
        new Request('http://store/apply', {
          method: 'POST',
          headers,
          body: JSON.stringify(rows),
        }),
      )
      assertEquals(answer.status, 200, await answer.text())
      if (settle) await ctx.settled()
    },
    watch: async (person: string, line: string, id: string) => {
      let answer = await store.fetch(
        new Request('http://store/person/ws', {
          headers: { ...headers, 'x-yak-person': person, upgrade: 'websocket' },
        }),
      )
      assertEquals(answer.status, 101, await answer.text())
      let ws = made.at(-1)![1]
      await store.webSocketMessage(ws, JSON.stringify({ subscribe: line, id }))
      await until(() => ws.sent.some((frame) => frame.id == id))
      return ws
    },
  }
  ctx.storage.sql.exec = (query, ...bindings) => {
    if (counted(query)) at.reads++
    return exec(query, ...bindings)
  }
  return at
}

let headers = { ...KERNEL, 'x-store': PLATFORM_STORE, [KIND]: 'directory' }

test('directory refreshes share seat reads across tabs and keep each person’s current spaces', () =>
  directory(seats, async (at) => {
    let people = ['ada', 'bea'].map((slug) => ({
      slug,
      person: mint(),
      space: mint(),
      seat: mint(),
    }))
    let [ada, bea] = people
    await at.apply([
      ...people.flatMap(({ slug, person, space, seat }) => [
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
    let tabs = []
    for (let { slug, person } of people) {
      for (let i = 0; i < 3; i++) {
        tabs.push({ slug, ws: await at.watch(person, SIDE_SPACES, 'spaces') })
      }
    }
    for (let title of ['New title', 'Newest title']) {
      at.reads = 0
      for (let { ws } of tabs) ws.sent.splice(0)
      await at.apply([{ entity: { eid: people[0].space }, doc: { title } }])
      assertEquals(at.reads, 2)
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

    at.reads = 0
    for (let { ws } of tabs) ws.sent.splice(0)
    at.restart()
    let route = await at.fetch(
      new Request('http://store/query?q=.space', { headers }),
    )
    assertEquals(route.status, 200)
    await route.json()
    await at.ctx.settled()
    await until(() =>
      tabs.every(({ ws }) => ws.sent.some((frame) => frame.id == 'spaces'))
    )
    assertEquals(at.reads, 2)
    for (let { slug, ws } of tabs) {
      let frame = ws.sent.find((f) => f.id == 'spaces')
      assert(frame?.bundles)
      assertEquals(
        pickedOf(frame.bundles).map(({ slug, owner }) => [slug, owner]),
        slug == 'ada' ? [['ada', true], ['bea', false]] : [['bea', true]],
      )
    }
  }))

// One ask of a person's messages (friends.ts `messagesOf`): its seek of the
// newest sent to them, the first of the reads each ask makes.
let messages = (query: string) =>
  query.includes('"knock"."target" = (select') &&
  query.includes('order by "knock"."at" desc')

test('a burst of directory writes asks a person’s Updates again twice at most', () =>
  directory(messages, async (at) => {
    let [ada, bo, space] = [mint(), mint(), mint()]
    await at.apply([
      { entity: { eid: ada }, person: {}, doc: { title: 'Ada' } },
      { entity: { eid: bo }, person: {}, doc: { title: 'Bo' } },
      { entity: { eid: space }, space: { slug: 'ada', store: 'ada' } },
      {
        entity: { eid: mint() },
        member: { person: ada, space, role: 'owner', own: true },
      },
    ])
    await at.watch(ada, updateOffers(space), 'offers')
    at.reads = 0
    await Promise.all(Array.from({ length: 8 }, (_, i) =>
      at.apply([{
        entity: { eid: mint() },
        knock: { target: ada, from: bo },
        doc: { body: `hello ${i}` },
      }], false)))
    await at.ctx.settled()
    assert(
      at.reads > 0 && at.reads <= 2,
      `${at.reads} reads of Ada's messages`,
    )
  }))

// A deletion is judged by what it took (@yaks/api/reached `computed`): a
// spent job's wake row, which no line draws, asks none
// again, and a seat taken away still does.
test('a deleted wake row asks no person’s line again, and a deleted seat does', () =>
  directory(seats, async (at) => {
    let [ada, own, bea, seat, wake] = [mint(), mint(), mint(), mint(), mint()]
    await at.apply([
      { entity: { eid: ada }, person: {}, doc: { title: 'Ada' } },
      { entity: { eid: own }, space: { slug: 'ada', store: 'ada' } },
      { entity: { eid: bea }, space: { slug: 'bea', store: 'bea' } },
      {
        entity: { eid: mint() },
        member: { person: ada, space: own, role: 'owner' },
      },
      {
        entity: { eid: seat },
        member: { person: ada, space: bea, role: 'editor' },
      },
      {
        entity: { eid: wake },
        wake: { at: null, note: 'Compile this release again' },
        sweep: { kind: 'remake' },
      },
    ])
    let ws = await at.watch(ada, SIDE_SPACES, 'spaces')
    let deleted = async (eid: string) => {
      at.reads = 0
      await at.apply([{ entity: { eid }, $delete: true }])
      return at.reads
    }
    assertEquals(await deleted(wake), 0)
    assert(await deleted(seat) > 0)
    let frame = ws.sent.findLast((f) => f.id == 'spaces')
    assertEquals(pickedOf(frame!.bundles!).map((p) => p.slug), ['ada'])
  }))
