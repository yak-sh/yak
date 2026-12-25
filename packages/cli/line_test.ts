/// <reference lib="deno.ns" />
// A command line handed to the server running over its graph: the client's own
// `ask`, over a connection held in memory, to the route a composed web host
// answers it at.
import { memory } from '@yaks/file/memory'
import * as io from '@yaks/file/io'
import { equal, ok, test, throws } from '@yaks/testing'
import { compose } from './host.ts'
import { read } from './config.ts'
import { ask, type Line, placed, type Wire } from './line.ts'
import { answer, lineStart } from './routes.ts'
import { close } from './held.ts'
import { open } from '@yaks/sqlite/db'

let dir = memory()
let config = `${dir}/yak.json`
await io.writeTextFile(
  config,
  JSON.stringify({
    db: './yak.db',
    port: 1,
    duties: false,
    plugins: [
      '@yaks/api',
      '@yaks/mcp',
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/id',
      '@yaks/doc',
      '@yaks/edge',
      '@yaks/project',
      '@yaks/task',
      '@yaks/session',
      '@yaks/process',
    ],
  }),
)
// The graph the config names is held in memory.
let host = await compose(read(config), ['graph', 'web'], undefined, {
  path: config,
  db: open(':memory:'),
})
let eid = crypto.randomUUID()
await host.graph.apply([{ entity: { eid }, doc: { title: 'Fix ü' }, task: {} }])
let { db } = placed(JSON.parse(await io.readTextFile(config)), config)!

let line = (argv: string[], more: Partial<Line> = {}): Line => ({
  argv: ['--config', config, ...argv],
  cwd: dir,
  ms: performance.now(),
  started: performance.timeOrigin + performance.now(),
  env: { HOME: dir },
  ...more,
})

// A server's end of one connection. `lose` drops it before or after the body
// is read.
let wire = (lose?: 'before' | 'after'): Wire => {
  let sent = ''
  let out: Uint8Array[] = []
  let asked = false
  return {
    write: (bytes) => {
      sent += new TextDecoder().decode(bytes)
      return Promise.resolve(bytes.length)
    },
    read: async (into) => {
      if (!out.length) {
        let [head, body] = sent.split(/\r\n\r\n(.*)/s)
        if (!asked) {
          if (lose == 'before') return null
          asked = true
          out.push(new TextEncoder().encode('HTTP/1.1 100 Continue\r\n\r\n'))
        } else if (body && lose != 'after') {
          sent = ''
          let headers = head.split('\r\n').slice(1).map((h) => h.split(': '))
          let answer = await host.handler!(
            new Request('http://localhost/command', {
              method: 'POST',
              headers: headers as [string, string][],
              body,
            }),
          )
          let said = new Uint8Array(await answer.arrayBuffer())
          out.push(
            new TextEncoder().encode(
              `HTTP/1.1 ${answer.status} X\r\ncontent-length: ${said.length}\r\n\r\n`,
            ),
            said,
          )
        } else return null
      }
      let next = out.shift()!
      into.set(next)
      return next.length
    },
  }
}

test('a line start is translated across process clock origins', () => {
  // The server began at 20 s; the caller began at 30 s and started the
  // command 125 ms later. Its server-local start is 10.125 s.
  let started = lineStart({ ms: 125, started: 30_125 }, 10_250, 20_000)
  equal(started, 10_125)
  equal(10_250 - started, 125)
})

test('an older line starts timing on the server clock', () => {
  equal(lineStart({ ms: 125 }, 10_250, 20_000), 10_250)
})

let shown = await ask(wire(), db, line(['graph', 'show', eid, '--json']))

test('the server runs a line and says what it printed', () => {
  equal(shown?.code, 0)
  equal(shown?.said.map(([fd]) => fd), [1])
  equal(JSON.parse(shown!.said[0][1]).result[0].doc.title, 'Fix ü')
})

test('a line the server cannot run whole is left, with nothing run', async () => {
  let left: [string, Line][] = [
    ['a write no session makes', line(['graph', 'apply', '--bundles', '[]'])],
    ['a value on stdin', line(['graph', 'query', '-'])],
    ['a value in a file', line(['graph', 'query', '@q.txt'])],
    ['a held answer', line(['graph', 'query', '.task', '--tui'])],
    ['a server', line(['serve'])],
    ['a command of this terminal', line(['restart'])],
    ['a word nobody claims', line(['nonesuch'])],
    ['a remote host', { ...line([]), argv: ['--host', 'yaks.app', 'x'] }],
    ['another config', { ...line([]), argv: ['--config', '/b.json', 'task'] }],
  ]
  for (let [why, said] of left) {
    equal(await ask(wire(), db, said), undefined, why)
  }
  equal(await ask(wire(), '/other.db', line(['version'])), undefined)
})

// A command with no server opens the graph itself, so this one's is in memory.
let own = `${dir}/own.json`
await io.writeTextFile(
  own,
  JSON.stringify({
    ...JSON.parse(await io.readTextFile(config)),
    db: ':memory:',
  }),
)

test('with no server, a line that only reads runs here and the rest are left', async () => {
  let asked = (...argv: string[]) =>
    line([], { argv: ['--config', own, ...argv] })
  try {
    let said = await answer(asked('graph', 'query', '.task', '--json'), own)
    equal(said?.code, 0)
    equal(JSON.parse(said!.said[0][1]).result, [])
    let write = {
      ...asked('graph', 'apply', '--bundles', '[]'),
      env: { HOME: dir, CLAUDE_CODE_SESSION_ID: 'run' },
    }
    equal(await answer(write, own), undefined)
  } finally {
    await close()
  }
})

test('a connection lost before the line is read leaves it, and after is an error', async () => {
  let said = line(['version'])
  equal(await ask(wire('before'), db, said), undefined)
  await throws(() => ask(wire('after'), db, said), 'closed before it answered')
  ok((await ask(wire(), db, said))?.said.length)
})

test('a line whose client left before it was read is refused, not a failure', async () => {
  let answer = await host.handler!(
    new Request('http://localhost/command', {
      method: 'POST',
      headers: { 'x-yak-db': db },
      body: new ReadableStream({
        start: (c) => c.error(new DOMException('gone', 'BadResource')),
      }),
    }),
  )
  equal(answer.status, 400)
  equal(answer.headers.get('x-request-id'), null)
})

test('a server that never starts reading is left, and sent no line', async () => {
  let sent = ''
  let hung: Wire = {
    read: () => new Promise(() => {}),
    write: (bytes) => {
      sent += new TextDecoder().decode(bytes)
      return Promise.resolve(bytes.length)
    },
  }
  equal(await ask(hung, db, line(['restart']), 0), undefined)
  ok(sent.endsWith('\r\n\r\n'))
})
