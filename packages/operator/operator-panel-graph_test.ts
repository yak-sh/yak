// A panel whose ticket is spent stops trying its socket.
import { FakeTime } from '@std/testing/time'
import { equal, test } from '@yaks/testing'
import { operatorTalkWords } from './operator-talk.ts'
import { panelGraph } from './operator-panel-graph.ts'
import { ticketed } from './operator-panel.ts'

// A handshake the server refuses, as a browser tells it: closed, no status.
class Refused extends EventTarget {
  readyState = 0
  constructor() {
    super()
    setTimeout(() => this.close())
  }
  send() {}
  close() {
    if (this.readyState == 3) return
    this.readyState = 3
    this.dispatchEvent(new CloseEvent('close', { code: 1006 }))
  }
}

test('a panel refused for its ticket asks for another once and leaves its socket shut', async () => {
  using time = new FakeTime()
  let tries = 0, renewed = 0
  let signal = new AbortController()
  let { fetch } = ticketed(
    't',
    Date.now() / 1000 + 4 * 3600,
    () => {
      if (signal.signal.aborted) return
      renewed++
      signal.abort()
    },
    () => Promise.resolve(new Response(null, { status: 401 })),
  )
  let graph = panelGraph('https://panel.test/_operator-panel', {
    vault: false,
    wireVault: false,
    fetch: (request) => fetch(request),
    connect: () => {
      tries++
      return new Refused() as unknown as WebSocket
    },
  }, signal.signal)
  graph([operatorTalkWords]).watch('.operatorTalk', { evaluate: 'server' })
  await time.tickAsync(10_000)
  equal(tries > 1, true)
  await fetch('https://panel.test/_operator-panel/query')
  equal(renewed, 1)
  let before = tries
  await time.tickAsync(600_000)
  equal([tries, renewed], [before, 1])
})
