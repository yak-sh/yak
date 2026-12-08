import { clock, equal, test, throws } from '@yaks/testing'
import { machineSessions } from './machine.ts'
import { EXTENSION_UNAVAILABLE } from './machine-wire.ts'
import { CONNECT, openSession } from './session.ts'

let fixture = () => {
  let time = clock()
  let calls: string[] = []
  let started = Promise.withResolvers<void>()
  let socket = new class extends EventTarget {
    readyState: number = WebSocket.OPEN
    ready = false
    waiting: string[] = []
    accept() {}
    send(data: string) {
      started.resolve()
      if (this.ready) this.answer(data)
      else this.waiting.push(data)
    }
    answer(data: string) {
      let { id, method } = JSON.parse(data)
      let result = method == 'Browser.getVersion'
        ? { product: 'Chrome' }
        : method == 'Target.getBrowserContexts'
        ? { browserContextIds: [] }
        : {}
      queueMicrotask(() => {
        this.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({ id, result }),
          }),
        )
      })
    }
    start() {
      this.ready = true
      for (let data of this.waiting.splice(0)) this.answer(data)
    }
    close(code: number) {
      this.readyState = WebSocket.CLOSED
      this.dispatchEvent(new CloseEvent('close', { code }))
    }
  }()
  let sessions = machineSessions(
    {
      fetch: (req) => {
        let path = new URL(req.url).pathname
        calls.push(path)
        return Promise.resolve(
          path == '/open'
            ? Object.assign(new Response(), { webSocket: socket })
            : new Response(null, { status: 204 }),
        )
      },
    },
    () => crypto.randomUUID(),
    ['example.com'],
    'https://example.com/build.zip',
  )
  let open = (acquire = sessions.acquire) =>
    openSession(
      { ...sessions, acquire },
      time.now() + sessions.opening!.total,
      time,
      {
        hold: () => {},
        report: (error) => {
          throw error
        },
      },
    )
  return { time, calls, started, socket, sessions, open }
}

test('an extension download past the ordinary deadline can still start a browser', async () => {
  let { time, calls, started, socket, open } = fixture()
  let opening = open()
  await started.promise
  await time.advance(CONNECT + 1)
  equal(calls, ['/open'])
  socket.start()
  let { browser, close } = await opening
  equal(browser.connected, true)
  await close()
  equal(calls, ['/open', '/close'])
  equal(time.pending(), 0)
})

test('an unreachable extension produces an actionable error without a second download', async () => {
  let { time, calls, started, socket, open } = fixture()
  let failed = throws(
    open,
    'The browser machine could not download or unpack the extension',
  )
  await started.promise
  await time.advance(CONNECT + 1)
  equal(calls, ['/open'])
  socket.close(EXTENSION_UNAVAILABLE)
  await failed
  equal(calls, ['/open', '/close'])
  equal(time.pending(), 0)
})

test('the extension failure is kept if it arrives while the allocation is being saved', async () => {
  let { time, calls, socket, sessions, open } = fixture()
  await throws(
    () =>
      open(async (signal) => {
        let id = await sessions.acquire(signal)
        socket.close(EXTENSION_UNAVAILABLE)
        return id
      }),
    'The browser machine could not download or unpack the extension',
  )
  equal(calls, ['/open', '/close'])
  equal(socket.waiting, [])
  equal(time.pending(), 0)
})
