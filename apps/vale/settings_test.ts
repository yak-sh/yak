// What a player sets is read back by the next page they open: a stranger's in
// the same browser, a person's on any device.
import { clock, test, tick } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { api, subscriptions } from '@yaks/api'
import { stash, type Vault } from '@yaks/client'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { writeLog } from '@yaks/sqlite/writes'
import { loadVocab } from '@yaks/vocab'
import { pair } from '../../packages/sync/testing.ts'
import core from '../../packages/kernel/vocab.json' with { type: 'json' }
import provenance from '../../packages/provenance/vocab.json' with {
  type: 'json',
}
import { timer } from './clock_fixture.ts'
import { connect } from './net.ts'
import { BROWSER, type Kept, preferences } from './settings.ts'
import words from './vocab.json' with { type: 'json' }

let vocab = loadVocab([words, core, provenance])
let PERSON = '11111111-1111-4111-8111-111111111111'

// Every setting on the menu, each away from what it starts as.
let changed: Kept = {
  steering: { swapped: true, strafe: true, hide_cursor: false },
  loudness: {
    muted: true,
    music_muted: true,
    music: 0.2,
    effects: 0.3,
    voice: 0.4,
  },
  graphics: { frames: 30, voxel: 0.5 },
}
let kinds = Object.keys(changed) as (keyof Kept)[]

let server = () => {
  let time = clock()
  let db = open(':memory:'), rows = storage(db, vocab)
  rows.install()
  let store = graph({ storage: rows, vocab })
  let sockets: ReturnType<typeof pair>['server'][] = []
  let serve = api({
    graph: store,
    writes: writeLog(db),
    subs: subscriptions(store, {
      activity: store,
      timer: timer(time),
      now: time.now,
    }),
    socketTimer: timer(time),
    socketNow: time.now,
    authenticate: () => ({ by: PERSON }),
    upgrade: () => ({
      socket: sockets.shift()!,
      response: new Response(null, { status: 101 }),
    }),
  })
  /** A page load in the browser that keeps `vault`. */
  let load = async (vault: Vault, person: string | null) => {
    let page = connect(new URL('http://vale.test/'), vocab, {
      vault,
      time: time.now,
      timer: timer(time),
      fetch: (r) => serve(r),
      connect: () => {
        let both = pair()
        sockets.push(both.server)
        Promise.resolve(serve(
          new Request('http://vale.test/ws', {
            headers: { upgrade: 'websocket' },
          }),
        )).then(() => {
          both.server.emit('open')
          both.client.emit('open')
        })
        return both.client
      },
    })
    let prefs = preferences(page.client)
    await prefs.open({ person, writes: true })
    return { prefs, [Symbol.dispose]: page.close }
  }
  return { store, load }
}

let read = (prefs: ReturnType<typeof preferences>) =>
  Object.fromEntries(kinds.map((kind) => [kind, prefs.get(kind)]))
let change = async (prefs: ReturnType<typeof preferences>) => {
  for (let kind of kinds) {
    assertEquals(await prefs.set(kind, changed[kind]), true)
  }
}

test("a stranger's every setting is read back after a reload, and stays in their browser", async () => {
  let { store, load } = server(), vault = stash()
  {
    using page = await load(vault, null)
    await change(page.prefs)
  }
  using again = await load(vault, null)
  assertEquals(read(again.prefs), changed)
  assertEquals(await store.get([BROWSER]), [])
  using elsewhere = await load(stash(), null)
  assertEquals(elsewhere.prefs.get('steering').strafe, false)
})

test("a person's every setting is read back on another device", async () => {
  let { load } = server()
  {
    using page = await load(stash(), PERSON)
    await change(page.prefs)
  }
  using again = await load(stash(), PERSON)
  assertEquals(read(again.prefs), changed)
})

test('a setting is heard as it is set, before the store answers', async () => {
  let { load } = server()
  for (let person of [null, PERSON]) {
    using page = await load(stash(), person)
    let heard: boolean[] = []
    page.prefs.follow(() => heard.push(page.prefs.get('loudness').muted))
    let kept = page.prefs.set('loudness', { muted: true })
    assertEquals(heard, [false, true])
    await kept
  }
})

test('signing in carries settings over only where the person has none', async () => {
  let { store, load } = server(), vault = stash()
  await store.apply([{ entity: { eid: PERSON }, graphics: { frames: 60 } }])
  {
    using page = await load(vault, null)
    await change(page.prefs)
  }
  {
    using page = await load(vault, PERSON)
    assertEquals(page.prefs.get('steering'), changed.steering)
    assertEquals(page.prefs.get('graphics').frames, 60)
    await tick()
  }
  using elsewhere = await load(stash(), PERSON)
  assertEquals(elsewhere.prefs.get('loudness'), changed.loudness)
  assertEquals(elsewhere.prefs.get('graphics').frames, 60)
})
