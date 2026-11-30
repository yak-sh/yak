/// <reference lib="deno.ns" />
// A query as a value: it answers at once, it answers again when a local write
// moves it, it answers again when the server pushes one, and it stops when it
// is closed.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, transient } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { client } from './client.ts'
import { box, boxClient, pair, server, titles } from './testing.ts'
import type { Hold, Make } from './watch.ts'

let subscribes = (sent: unknown[] | undefined): unknown[] | undefined =>
  sent?.filter((m) => !!m && typeof m == 'object' && 'subscribe' in m)
    .map((m) => {
      let sub = m as { subscribe: unknown; id: unknown }
      return { subscribe: sub.subscribe, id: sub.id }
    })

let dal = (eid = 'r1', serves = 4): Bundle => ({
  entity: { eid },
  doc: { title: 'Dal' },
  recipe: { serves, course: 'dinner' },
})

test('a watch answers now, and again on a local apply', () => {
  let c = boxClient()
  c.mutate([dal()])

  let dinners = c.watch('.recipe.course=dinner&?doc')
  assertEquals(titles(dinners.value), ['Dal'])

  let heard: string[][] = []
  dinners.subscribe((bundles) => heard.push(titles(bundles)))

  c.mutate([{
    entity: { eid: 'r2' },
    doc: { title: 'Pie' },
    recipe: { serves: 6, course: 'dinner' },
  }])
  assertEquals(titles(dinners.value), ['Dal', 'Pie'])
  assertEquals(heard, [['Dal', 'Pie']])
  c.close()
})

test('an entity that stops matching leaves the answer', () => {
  let c = boxClient()
  c.mutate([dal()])
  let dinners = c.watch('.recipe.course=dinner')

  c.mutate([{ entity: { eid: 'r1' }, recipe: { course: 'pudding' } }])
  assertEquals(dinners.value, [])
  c.close()
})

test('a watch restores a match when only its referenced entity changed', () => {
  let c = boxClient()
  c.mutate([dal(), { entity: { eid: 'n1' }, note: { recipe: 'r1', stars: 5 } }])
  let notes = c.watch('.note.recipe.recipe.course=dinner')
  assertEquals(notes.value.map(({ entity }) => entity.eid), ['n1'])
  c.mutate([{ entity: { eid: 'r1' }, recipe: { course: 'pudding' } }])
  assertEquals(notes.value, [])
  c.mutate([dal()])
  assertEquals(notes.value.map(({ entity }) => entity.eid), ['n1'])
  c.close()
})

test('a deleted entity leaves the answer', () => {
  let c = boxClient()
  c.mutate([dal()])
  let dinners = c.watch('.recipe.course=dinner')

  c.mutate([{ entity: { eid: 'r1' }, $delete: true }])
  assertEquals(dinners.value, [])
  c.close()
})

test('an unrelated write does not wake a watch', () => {
  let c = boxClient()
  c.mutate([dal()])
  let dinners = c.watch('.recipe.course=dinner')
  let heard = 0
  dinners.subscribe(() => heard++)

  c.mutate([{ entity: { eid: 'n1' }, note: { stars: 5, recipe: 'r1' } }])
  assertEquals(heard, 0)
  c.close()
})

let unchanged = boxClient(undefined, { provenance: false })

unchanged.mutate([dal()])
let heard = 0
for (
  let query of [
    '.recipe.course=dinner',
    '.entity.eid="r1"',
    '.recipe&.order=recipe.serves',
  ]
) unchanged.watch(query).subscribe(() => heard++)
let wakes = (b: Bundle) => (heard = 0, unchanged.mutate([b]), heard)

test('a write that changes nothing wakes no watch, and any change does', () => {
  // Unstamped, so that writing the same values again changes nothing.
  let c = unchanged

  assertEquals(wakes(dal()), 0)
  assertEquals(wakes({ entity: { eid: 'r1' }, recipe: { serves: 4 } }), 0)
  assertEquals(wakes({ entity: { eid: 'r1' }, recipe: { serves: 6 } }), 3)
  assertEquals(wakes({ entity: { eid: 'r1' }, doc: { title: 'Daal' } }), 3)
  c.close()
})

test('writing the same values again wakes no watch', () => {
  let c = boxClient()
  c.mutate([dal()])
  let heard = 0
  c.watch('.recipe.course=dinner').subscribe(() => heard++)

  c.mutate([dal()])
  assertEquals(heard, 0)
  c.close()
})

test('an ordered query re-reads, and comes back in order', () => {
  let c = boxClient()
  c.mutate([dal('r1', 4), { ...dal('r2', 9), doc: { title: 'Pie' } }])

  let most = c.watch('.recipe.course=dinner&.order=-recipe.serves&?doc')
  assertEquals(titles(most.value), ['Pie', 'Dal'])

  c.mutate([{ entity: { eid: 'r1' }, recipe: { serves: 20 } }])
  assertEquals(titles(most.value), ['Dal', 'Pie'])
  c.close()
})

test('a watch stops after close', () => {
  let c = boxClient()
  let dinners = c.watch('.recipe.course=dinner')
  let heard = 0
  dinners.subscribe(() => heard++)

  dinners.close()
  c.mutate([dal()])
  assertEquals(heard, 0)
  assertEquals(dinners.value, [])
  assertEquals(c.watches.size(), 0)
  c.close()
})

test('a watch carries what its query names, after a batch as at first', () => {
  let c = boxClient()
  c.mutate([dal()])
  let dinners = c.watch('.recipe.course=dinner')
  let carried = () => Object.keys(dinners.value[0]).sort()
  assertEquals(carried(), ['entity', 'recipe'])
  c.mutate([{ entity: { eid: 'r1' }, recipe: { serves: 8 } }])
  assertEquals(carried(), ['entity', 'recipe'])
  c.close()
})

test('one listener stops without stopping the watch', () => {
  let c = boxClient()
  let dinners = c.watch('.recipe.course=dinner&?doc')
  let heard = 0
  let stop = dinners.subscribe(() => heard++)
  stop()

  c.mutate([dal()])
  assertEquals(heard, 0)
  assertEquals(titles(dinners.value), ['Dal'])
  c.close()
})

test('a watch hears a frame the server pushed', async () => {
  let srv = server()
  let a = boxClient(srv)
  let b = boxClient(srv)

  let dinners = b.watch('.recipe.course=dinner&?doc')
  let heard: string[][] = []
  dinners.subscribe((bundles) => heard.push(titles(bundles)))
  await b.idle()

  a.mutate([dal()])
  await a.idle()
  assertEquals(titles(dinners.value), ['Dal'])
  assertEquals(heard.at(-1), ['Dal'])

  // And the departure the client could not have worked out for itself.
  a.mutate([{ entity: { eid: 'r1' }, recipe: { course: 'pudding' } }])
  await a.idle()
  assertEquals(dinners.value, [])
  a.close()
  b.close()
})

test('a closed watch drops the server subscription', async () => {
  let srv = server()
  let c = boxClient(srv)
  let dinners = c.watch('.recipe.course=dinner')
  await c.idle()

  assertEquals(subscribes(c.socket()?.sent), [
    { subscribe: '.recipe.course=dinner', id: 's1' },
  ])
  dinners.close()
  assertEquals(c.socket()?.sent.at(-1), { unsubscribe: 's1' })
  c.close()
})

test('a signal factory backs the value', () => {
  let made: Hold<unknown>[] = []
  let signal: Make = <T>(value: T) => {
    let held = { value }
    made.push(held)
    return held
  }
  let c = boxClient(undefined, { signal })
  let dinners = c.watch('.recipe.course=dinner&?doc')
  assertEquals(made.length, 2)

  c.mutate([dal()])
  // The page reads the signal; the watch wrote to it.
  assertEquals(titles(made[0].value as Bundle[]), ['Dal'])
  assertEquals(dinners.value, made[0].value)
  c.close()
})

test('closing during an asynchronous first read cannot resurrect a watch', async () => {
  let c = boxClient()
  let initial = c.graph.read.bind(c.graph)
  let release!: (rows: Bundle[]) => void
  c.graph.read = () => new Promise<Bundle[]>((resolve) => release = resolve)
  let watch = c.watch('.recipe')
  watch.close()
  release([])
  await Promise.resolve()
  assertEquals(c.watches.size(), 0)
  c.graph.read = initial
  c.close()
})

test('closing a client during an asynchronous read closes its pending watches', async () => {
  let c = boxClient()
  let release!: (rows: Bundle[]) => void
  c.graph.read = () => new Promise<Bundle[]>((resolve) => release = resolve)
  c.watch('.recipe')
  c.close()
  release([])
  await Promise.resolve()
  assertEquals(c.watches.size(), 0)
})

test('local ready is reactive and an empty asynchronous answer notifies', async () => {
  let c = boxClient()
  let release!: (rows: Bundle[]) => void
  c.graph.read = () => new Promise<Bundle[]>((resolve) => release = resolve)
  let w = c.watch('.recipe')
  let heard: boolean[] = []
  w.subscribe(() => heard.push(w.ready))
  assertEquals(w.ready, false)
  release([])
  await Promise.resolve()
  assertEquals(w.ready, true)
  assertEquals(heard, [true])
  c.close()
})

test('identical local watches share evaluation but not listener ownership', () => {
  let c = boxClient()
  let a = c.watch('.recipe&?doc')
  let b = c.watch('.recipe&?doc', { remote: false })
  assertEquals(c.watches.size(), 1)
  assertEquals(a.ready, true)
  let heard = 0
  let same = () => heard++
  a.subscribe(same)
  b.subscribe(same)
  a.close()
  a.close()
  a.subscribe(same) // a closed handle cannot acquire another listener
  c.mutate([dal()])
  assertEquals(heard, 1)
  assertEquals(titles(b.value), ['Dal'])
  assertEquals(c.watches.size(), 1)
  b.close()
  assertEquals(c.watches.size(), 0)
  c.close()
})

// A subscription registry needs wire answers, not an API and another graph.
let sharedSocket = pair().client
let answered = 0
let sharedRemote = Object.assign(
  client(box, [], {
    url: 'http://box.test',
    vault: false,
    wireVault: false,
    connect: () => sharedSocket,
  }),
  {
    socket: () => sharedSocket,
    idle: async () => {
      let sent = subscribes(sharedSocket.sent) as { id: string }[]
      for (let sub of sent.slice(answered)) {
        sharedSocket.emit(
          'message',
          JSON.stringify({ id: sub.id, bundles: [] }),
        )
      }
      answered = sent.length
      await sharedRemote.wire!.idle()
    },
  },
)
sharedRemote.wire!.open()
sharedSocket.emit('open')
await sharedRemote.ready

test('remote watches share one sub until the last independent close', async () => {
  let c = sharedRemote
  let a = c.watch('.recipe.course=dinner')
  let b = c.watch('.recipe.course=dinner', { remote: true })
  assertEquals(a.ready, false)
  assertEquals(b.ready, false)
  assertEquals(c.watches.size(), 1)
  let heard: boolean[] = []
  b.subscribe(() => heard.push(b.ready))
  await c.idle()
  assertEquals(a.ready, true)
  assertEquals(b.ready, true)
  assertEquals(heard, [true]) // an empty answer is still an answer
  assertEquals(subscribes(c.socket()?.sent), [{
    subscribe: '.recipe.course=dinner',
    id: 's1',
  }])
  a.close()
  a.close()
  assertEquals(subscribes(c.socket()?.sent)?.length, 1)
  b.close()
  assertEquals(c.socket()?.sent.at(-1), { unsubscribe: 's1' })
  assertEquals(c.watches.size(), 0)
  let again = c.watch('.recipe.course=dinner')
  await c.idle()
  assertEquals(subscribes(c.socket()?.sent)?.at(-1), {
    subscribe: '.recipe.course=dinner',
    id: 's2',
  })
  assertEquals(again.ready, true)
  c.close()
  assertEquals(c.socket()?.sent.at(-1), { unsubscribe: 's2' })
})

// The registry contract observes the client and its sent subscribe frames.
let differentSocket = pair().client
let differentWatches = Object.assign(
  client(box, [], {
    url: 'http://box.test',
    vault: false,
    wireVault: false,
    connect: () => differentSocket,
  }),
  {
    socket: () => differentSocket,
    idle: (): Promise<void> => differentWatches.wire!.idle(),
  },
)
differentWatches.wire!.open()
differentSocket.emit('open')
await differentWatches.ready

test('different options and query text never collapse into one watch', async () => {
  let c = differentWatches
  c.watch('.recipe')
  c.watch('.recipe', { remote: false })
  c.watch('.recipe', { now: 1 })
  c.watch('.recipe', { now: 2 })
  c.watch('.recipe.course=dinner')
  assertEquals(c.watches.size(), 5)
  await c.idle()
  assertEquals(subscribes(c.socket()?.sent)?.length, 4)
  c.close()
  assertEquals(c.watches.size(), 0)
})

// A page keeps its own state (an open panel, a completion's caret) in words
// that never leave it, through the client it shares with its store, and the
// store need not know those words at all (Mossvale's panels and completion).
let mine = {
  component: true,
  sync: 'none',
  durable: 'connection',
  properties: { at: { type: 'string' } },
}
let page = loadVocab([{ $defs: { Panels: mine, Completion: mine } }])
// The store knows neither page-owned component. Drive its empty answer and
// refusal directly; this contract needs no API server or server graph.
let pageFixture = async () => {
  let pageSocket = pair().client
  let pageWrites = 0
  let pageTrouble: unknown[] = []
  let pageClient = client(page, [], {
    url: 'http://box.test',
    vault: false,
    wireVault: false,
    connect: () => pageSocket,
    fetch: () => {
      pageWrites++
      return Response.json([])
    },
    report: (trouble) => void pageTrouble.push(trouble),
  })
  pageClient.wire!.open()
  pageSocket.emit('open')
  await pageClient.ready
  return {
    c: pageClient,
    socket: pageSocket,
    writes: () => pageWrites,
    trouble: pageTrouble,
  }
}

for (let unknown of [false, true]) {
  let page = await pageFixture()
  let query = unknown ? '.Completion' : '.entity.eid="hero/menu"'
  let w = page.c.watch(query)
  test(
    unknown
      ? 'a remote watch shows the page own rows after an unknown-component refusal'
      : "a remote watch shows the page's own rows, which no server answers",
    async () => {
      let { c, socket } = page
      let row: Bundle = unknown
        ? { entity: { eid: 'chat' }, Completion: { at: '/w' } }
        : { entity: { eid: 'hero/menu' }, Panels: { at: 'bag' } }
      let heard: number[] = []
      w.subscribe((rows) => heard.push(rows.length))
      assertEquals(w.value, [])
      let sub = subscribes(socket.sent)?.at(-1) as { id: string }
      socket.emit(
        'message',
        JSON.stringify({
          id: sub.id,
          ...unknown
            ? {
              refused: {
                error: 'Refused',
                message: 'unknown component Completion',
              },
            }
            : { bundles: [] },
        }),
      )
      await c.wire!.idle()
      await c.mutate([row])
      assertEquals([heard.at(-1), w.value.length], [1, 1])
      assertEquals(page.writes(), 0)
      assertEquals(page.trouble.length, unknown ? 1 : 0)
      c.close()
    },
  )
}

test('cached results do not make a new or disconnected remote watch ready', async () => {
  let srv = server()
  let c = boxClient(srv)
  c.mutate([dal()])
  await c.idle()
  let w = c.watch('.recipe&?doc')
  assertEquals(titles(w.value), ['Dal'])
  assertEquals(w.ready, false)
  await c.idle()
  assertEquals(w.ready, true)
  let heard: boolean[] = []
  w.subscribe(() => heard.push(w.ready))
  let old = c.socket()!
  old.close()
  assertEquals(w.ready, false)
  assertEquals(titles(w.value), ['Dal'])
  c.fire()
  await c.idle()
  assertEquals(w.ready, true)
  assertEquals(heard[0], false)
  assertEquals(heard.at(-1), true)
  old.emit('message', JSON.stringify({ id: 's1', bundles: [dal('late')] }))
  assertEquals(c.ent('late'), undefined)
  c.close()
})

test('late frames after unsubscribe cannot refill the graph', async () => {
  let c = boxClient(server())
  let w = c.watch('.recipe')
  await c.idle()
  w.close()
  c.socket()!.emit(
    'message',
    JSON.stringify({ id: 's1', bundles: [dal('late')] }),
  )
  assertEquals(c.ent('late'), undefined)
  assertEquals(c.wire!.ready('s1'), false)
  c.close()
})

test('a refused remote subscription is never ready', async () => {
  let c = boxClient(server())
  let w = c.watch('.recipe')
  await c.idle()
  c.socket()!.emit(
    'message',
    JSON.stringify({
      id: 's1',
      refused: { error: 'Refused', message: 'permission changed' },
    }),
  )
  assertEquals(w.ready, false)
  assertEquals(c.trouble.length, 1)
  c.close()
})

test('closing one watch does not disconnect other transient observers', async () => {
  const c = client(
    loadVocab([{
      $defs: {
        text: {
          component: true,
          properties: { body: { type: 'string' } },
        },
      },
    }]),
    [],
    { vault: false },
  )
  try {
    c.mutate([{ entity: { eid: 'd' }, text: { body: '' } }])
    const first = c.watch('.text'), second = c.watch('!text.body')
    first.close()
    const live = await transient(c.graph).begin('d', 'text', 'body', 's')
    live.append('visible')
    assertEquals(second.value[0].text, { body: 'visible' })
    live.discard()
    assertEquals(second.value[0].text, { body: '' })
  } finally {
    c.close()
  }
})
