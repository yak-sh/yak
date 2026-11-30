// The machine runs only this connector and its isolated Chrome processes.
import { spawn } from 'node:child_process'
import process from 'node:process'
import type { Duplex } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import {
  browserHosts,
  MACHINE_BROWSER_PROTOCOL,
  MACHINE_CAPACITY,
  MAX_FRAME,
  type Packet,
  packet,
} from './machine-wire.ts'
import { machinePool } from './machine-pool.ts'

let [address, credentialFile, profiles, chrome = '/usr/bin/chromium'] =
  Deno.args
let url = new URL(address)
if (url.protocol != 'wss:' || url.username || url.password) {
  throw new Error('Provide the secure machine browser address')
}
let credential = (await Deno.readTextFile(credentialFile)).trim()
if (!/^[0-9a-f]{64}$/.test(credential)) {
  throw new Error('Invalid machine browser credential')
}

let warmHosts = Deno.env.get('YAK_BROWSER_WARM_HOSTS')?.split(',') ?? []
if (warmHosts.length && !browserHosts(warmHosts)) {
  throw new Error('Invalid browser warm hosts')
}

let launch = (
  hosts: string[],
  receive: (data: string) => void,
  ended: () => void,
) => {
  let started = performance.now()
  let profile = Deno.makeTempDirSync({ dir: profiles })
  let directory = performance.now()
  let child = spawn(chrome, [
    '--headless',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-quic',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-pipe',
    '--host-resolver-rules=' +
    ['MAP * ^NOTFOUND', ...hosts.map((host) => 'EXCLUDE ' + host)].join(
      ', ',
    ),
    '--user-data-dir=' + profile,
    'about:blank',
  ], {
    detached: true,
    env: { HOME: profile, PATH: '/usr/bin:/bin' },
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
  })
  let input = child.stdio[3] as Duplex
  let output = child.stdio[4] as Duplex
  let spawned = performance.now()
  child.once('spawn', () => spawned = performance.now())
  let stopping = false
  let stop = () => {
    if (stopping || !child.pid) return
    stopping = true
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch (error) {
      if ((error as { code?: string }).code != 'ESRCH') throw error
    }
  }
  let ready = false
  let decode = new StringDecoder('utf8')
  let buffer = ''
  output.on('data', (chunk) => {
    buffer += decode.write(chunk)
    let at: number
    while ((at = buffer.indexOf('\0')) >= 0) {
      let data = buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
      if (!ready && JSON.parse(data).id === 0) {
        ready = true
        let ms = (duration: number) => Math.round(duration)
        console.info(
          `Chromium ready: profile directory ${
            ms(directory - started)
          } ms, spawn ${
            ms(spawned - directory)
          } ms, profile load and DevTools ${
            ms(performance.now() - spawned)
          } ms`,
        )
      } else receive(data)
    }
    if (buffer.length > MAX_FRAME) stop()
  })
  let send = (data: string) => {
    if (!input.write(data + '\0') && input.writableLength > MAX_FRAME) stop()
  }
  input.on('error', stop)
  output.on('error', stop)
  child.on('error', () => console.error('Could not launch Chromium'))
  child.on('close', () => {
    stop()
    try {
      Deno.removeSync(profile, { recursive: true })
    } finally {
      ended()
    }
  })
  // Process startup is complete when its browser-level pipe answers. This
  // request is consumed here, before the relay sees it.
  send(JSON.stringify({ id: 0, method: 'Browser.getVersion' }))
  return { send, close: stop, ready: () => ready }
}

let oneConnection = (ready: () => void) =>
  new Promise<void>((done) => {
    let opened = performance.now()
    let socket = new WebSocket(url, [MACHINE_BROWSER_PROTOCOL, credential])
    let last = Date.now()
    let send = (message: Packet) => {
      let text = JSON.stringify(message)
      if (socket.readyState == WebSocket.OPEN && text.length <= MAX_FRAME) {
        socket.send(text)
        return true
      }
      return false
    }
    let pool = machinePool(
      MACHINE_CAPACITY,
      launch,
      (id, data) => {
        if (!send({ kind: 'data', id, data })) pool.close(id)
      },
      (id) => send({ kind: 'close', id }),
      warmHosts,
    )
    let ping = setInterval(() => {
      if (Date.now() - last > 60_000) socket.close()
      else if (socket.readyState == WebSocket.OPEN) socket.send('ping')
    }, 20_000)
    socket.onopen = () => {
      last = Date.now()
      console.info(
        `Browser machine connected in ${
          Math.round(performance.now() - opened)
        } ms`,
      )
      ready()
    }
    socket.onmessage = ({ data }) => {
      last = Date.now()
      let message = packet(data)
      if (!message) return
      let { id } = message
      if (message.kind == 'open') {
        let state = pool.start(id, message.hosts)
        if (state) console.info(`Browser run allocated from Chromium ${state}`)
      } else if (message.kind == 'data') pool.send(id, message.data)
      else pool.close(id)
    }
    socket.onclose = () => {
      clearInterval(ping)
      pool.stop()
      done()
    }
  })

let delay = 1_000
while (true) {
  await oneConnection(() => {
    delay = 1_000
  })
  await new Promise((done) => setTimeout(done, delay))
  delay = Math.min(30_000, delay * 2)
}
