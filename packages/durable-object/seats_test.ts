// Sockets that stand by their person's seat: two people on one store, each
// sent only what the graph scopes to them, and one whose seat is taken away.
import { clock, equal, test, until } from '@yaks/testing'
import { subscriptions } from '@yaks/api'
import { graph } from '@yaks/graph'
import { and, eq } from '@yaks/query/core'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { FRESH, LAPSE, seated } from './seats.ts'
import type { Wire } from './sockets.ts'
import { durable } from './testing.ts'

let vocab = loadVocab({
  $defs: {
    note: {
      component: true,
      properties: { by: { type: 'string' }, text: { type: 'string' } },
    },
  },
})

let made = () => {
  let time = clock(Date.now()), live: Wire[] = []
  let levels = new Map([['ada', 'owner'], ['bea', 'editor']])
  let dir = { reads: 0, down: false }
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [{
      name: 'mine',
      scope: ({ opts }) =>
        opts.person ? { entity: and(eq('note.by', opts.person)) } : undefined,
    }],
  })
  let host = seated(
    subscriptions(g),
    {
      storage: durable(),
      acceptWebSocket: (ws) => void live.push(ws),
      getWebSockets: () => live,
    },
    undefined,
    {
      clock: time,
      admits: (level) => level == 'owner' || level == 'editor',
      seat: ({ person }) => {
        dir.reads++
        return dir.down
          ? Promise.reject(new Error('overloaded'))
          : Promise.resolve(levels.get(String(person)) ?? null)
      },
    },
  )
  let open = async (person: string) => {
    let sent: string[] = [], held: unknown = null
    let ws: Wire = {
      readyState: 1,
      send: (data) => void sent.push(data),
      close: () => void (ws.readyState = 3),
      serializeAttachment: (v) => void (held = structuredClone(v)),
      deserializeAttachment: () => held,
    }
    let factory = globalThis as { WebSocketPair?: unknown }
    factory.WebSocketPair = function () {
      return { 0: {}, 1: ws }
    }
    try {
      host.accept(
        new Request('https://do/ws', { headers: { upgrade: 'websocket' } }),
        { person, level: levels.get(person) ?? null },
      )
    } finally {
      delete factory.WebSocketPair
    }
    await host.message(ws, JSON.stringify({ subscribe: '.note', id: 'n' }))
    await until(() => sent.length > 0)
    return { ws, sent }
  }
  let write = (eid: string, by: string, text: string) =>
    g.apply([{ entity: { eid }, note: { by, text } }])
  return { time, levels, dir, host, open, write }
}

let two = made()
test('each person’s socket is sent only the rows the graph scopes to them', async () => {
  let ada = await two.open('ada'), bea = await two.open('bea')
  await two.write('a', 'ada', 'for ada')
  await two.write('b', 'bea', 'for bea')
  await until(() => ada.sent.length > 1 && bea.sent.length > 1)
  let [hers, theirs] = [ada.sent.join(), bea.sent.join()]
  equal([hers.includes('for ada'), hers.includes('for bea')], [true, false])
  equal([theirs.includes('for ada'), theirs.includes('for bea')], [false, true])
  equal(two.dir.reads, 0)
})

let moved = made()
test('a seat taken away closes its person’s socket and no one else’s', async () => {
  let ada = await moved.open('ada'), bea = await moved.open('bea')
  let heard = bea.sent.length
  moved.levels.delete('bea')
  await moved.host.reseat()
  await moved.write('b', 'bea', 'late')
  equal([ada.ws.readyState, bea.ws.readyState, bea.sent.length], [1, 3, heard])
})

let lost = made()
test('a held level outlives a directory that fails, until LAPSE', async () => {
  let bea = await lost.open('bea')
  lost.dir.down = true
  await lost.time.advance(FRESH + 1)
  await lost.write('b', 'bea', 'still here')
  await until(() => bea.sent.length > 1)
  equal(bea.ws.readyState, 1)
  await lost.time.advance(LAPSE)
  await lost.write('b', 'bea', 'too late')
  await until(() => bea.ws.readyState == 3)
  equal(bea.sent.join().includes('too late'), false)
})
