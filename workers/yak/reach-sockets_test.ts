// A tab's sockets at its stores (reach.ts `socketsOf`): the lines it watches
// at one store share one socket there, and a socket that keeps dropping
// backs off rather than coming straight back.
import { clock, equal, test } from '@yaks/testing'
import type { Frame } from '@yaks/reach'
import type { Door } from '@yaks/durable-object/door'
import { socketsOf } from '@yaks/platform/store-sockets'

type Socket = {
  said: unknown[]
  closed: boolean
  headers: unknown
  answer: (id: string, frame: Frame) => void
  drop: (code?: number, reason?: string) => void
}
type Heard = { data?: unknown; code?: number; reason?: string }

// A store whose every socket is kept, to answer and drop as a test says.
let store = () => {
  let sockets: Socket[] = []
  let door = ((_path: string, _init: unknown, headers: unknown) => {
    let heard: Record<string, ((e: Heard) => void)[]> = {}
    let fire = (type: string, e: Heard = {}) =>
      (heard[type] ?? []).forEach((fn) => fn(e))
    let socket: Socket = {
      said: [],
      closed: false,
      headers,
      answer: (id, frame) =>
        fire('message', { data: JSON.stringify({ ...frame, id }) }),
      drop: (code, reason) => {
        socket.closed = true
        fire('close', { code, reason })
      },
    }
    sockets.push(socket)
    return Promise.resolve(Object.assign(new Response(null), {
      webSocket: {
        accept: () => {},
        send: (text: string) => socket.said.push(JSON.parse(text)),
        close: () => void (socket.closed = true),
        addEventListener: (type: string, fn: (e: Heard) => void) =>
          (heard[type] ??= []).push(fn),
      },
    }))
  }) as unknown as Door
  return { door, sockets }
}

let rows = [{ entity: { eid: 'a' } }]

// One line watched at `path` with every draw the longest, and how long the
// newest socket, answered, held `held` ms, then dropped, waits to open again.
let dropping = async (
  c: ReturnType<typeof clock>,
  door: Door,
  sockets: Socket[],
  sink: (f: Frame) => void = () => {},
  path = '/ws',
) => {
  socketsOf({ clock: c, random: () => 1 })(door, 'at', 'line', sink, {}, path)
  await c.advance(0)
  return async (held = 0) => {
    let socket = sockets.at(-1)!
    socket.answer(String((socket.said[0] as { id: string }).id), {
      bundles: rows,
    })
    await c.advance(held)
    socket.drop()
    let before = sockets.length, start = c.now()
    while (sockets.length == before) await c.advance(100)
    return c.now() - start
  }
}

test('the lines a tab watches at one store share one socket, each hearing its own answers', async () => {
  let c = clock()
  let { door, sockets } = store()
  let watch = socketsOf({ clock: c })
  let heard: Record<string, Frame[]> = { one: [], two: [], three: [] }
  let stop = Object.keys(heard).map((line) =>
    watch(door, 'directory', line, (f) => heard[line].push(f), { p: 'ada' })
  )
  await c.advance(0)
  equal(sockets.length, 1)
  equal(sockets[0].said, [
    { subscribe: 'one', id: 'w0' },
    { subscribe: 'two', id: 'w1' },
    { subscribe: 'three', id: 'w2' },
  ])
  sockets[0].answer('w1', { bundles: rows })
  equal(heard, { one: [], two: [{ bundles: rows }], three: [] })

  // Another caller, or a line with something to say, has a socket of its own.
  watch(door, 'directory', 'one', () => {}, { p: 'bea' })
  watch(door, 'directory', 'one', () => {}, { p: 'ada' }, '/ws', () => () => {})
  await c.advance(0)
  equal(sockets.length, 3)

  stop[0]()
  equal(sockets[0].said.at(-1), { unsubscribe: 'w0' })
  stop[1]()
  stop[2]()
  equal(sockets[0].closed, true)
})

test('a socket that keeps dropping waits longer each time, until one holds ten seconds', async () => {
  let c = clock()
  let { door, sockets } = store()
  let heard: Frame[] = []
  let waited = await dropping(c, door, sockets, (f) => heard.push(f))
  equal([await waited(), await waited(), await waited()], [1000, 2000, 4000])
  equal(await waited(10_000), 1000)
  // Each answer after a socket opened again is said whole.
  equal(heard.map((f) => !!f.reset), [false, true, true, true])
})

test("the platform store's sockets that held come back over ten seconds, since every tab's drop at once when it takes new code", async () => {
  let c = clock()
  let { door, sockets } = store()
  let waited = await dropping(c, door, sockets, undefined, '/person/ws')
  equal([await waited(10_000), await waited(), await waited(10_000)], [
    10_000,
    2000,
    10_000,
  ])
})

test('a store that fails to open is tried again quietly, and its lines are told only once it has failed through the longest wait', async () => {
  let c = clock()
  let { door, sockets } = store()
  let failing = 6, tries: number[] = []
  let flaky = ((...args: Parameters<Door>) => {
    tries.push(c.now())
    return failing-- > 0
      ? Promise.resolve(new Response('busy', { status: 504 }))
      : door(...args)
  }) as unknown as Door
  let heard: Frame[] = []
  socketsOf({ clock: c, random: () => 1 })(
    flaky,
    'at',
    'line',
    (f) => heard.push(f),
    {},
    '/api/waiting/ws',
  )
  let failed = async (n: number) => {
    while (tries.length < n) await c.advance(100)
    await c.advance(0)
    return heard.length
  }
  let quiet = []
  for (let n = 1; n <= 5; n++) quiet.push(await failed(n))
  equal(quiet, [0, 0, 0, 0, 0])
  equal(await failed(6), 1)
  equal(heard[0].refused !== undefined, true)
  equal(tries, [0, 1000, 3000, 7000, 15_000, 31_000])
  // Still tried again, at the longest wait, and the socket then holds.
  while (sockets.length == 0) await c.advance(100)
  equal(tries.at(-1), 61_000)
})

test('a socket the store closed for a new handshake opens again as the caller stands now, and not at all once it stands nowhere', async () => {
  let c = clock()
  let { door, sockets } = store()
  let seat: string | undefined = 'editor', asked = 0
  let heard: Frame[] = []
  socketsOf({ clock: c, random: () => 1 })(
    door,
    'at',
    'line',
    (f) => heard.push(f),
    { seat: 'editor' },
    '/api/waiting/ws',
    undefined,
    () => Promise.resolve(++asked && seat ? { seat } : undefined),
  )
  let reopened = async (code?: number, reason?: string) => {
    let before = sockets.length
    sockets.at(-1)!.drop(code, reason)
    await c.advance(60_000)
    await new Promise((r) => setTimeout(r))
    return sockets.length > before ? sockets.at(-1)!.headers : undefined
  }
  await c.advance(0)
  // A drop opens again as the caller was, reading nothing.
  equal(await reopened(1006), { seat: 'editor' })
  equal(asked, 0)
  seat = 'owner'
  equal(await reopened(1012, 'authorization handshake required'), {
    seat: 'owner',
  })
  seat = undefined
  equal(await reopened(1012, 'authorization handshake required'), undefined)
  equal(String(heard.at(-1)?.refused).includes('at: no longer allowed'), true)
})
