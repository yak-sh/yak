// The machine runs only this connector and its isolated Chrome processes.
import { spawn } from 'node:child_process'
import process from 'node:process'
import type { Duplex } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import {
  MACHINE_BROWSER_PROTOCOL,
  MACHINE_CAPACITY,
  MAX_FRAME,
  type Packet,
  packet,
} from './machine-wire.ts'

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

let oneConnection = (ready: () => void) =>
  new Promise<void>((done) => {
    let socket = new WebSocket(url, [MACHINE_BROWSER_PROTOCOL, credential])
    let sessions = new Map<
      string,
      { send(data: string): void; close(): void }
    >()
    let last = Date.now()
    let send = (message: Packet) => {
      let text = JSON.stringify(message)
      if (socket.readyState == WebSocket.OPEN && text.length <= MAX_FRAME) {
        socket.send(text)
        return true
      }
      return false
    }
    let close = (id: string) => sessions.get(id)?.close()
    let start = (id: string, hosts: string[]) => {
      if (sessions.has(id)) return
      if (sessions.size >= MACHINE_CAPACITY) {
        send({ kind: 'close', id })
        return
      }
      let profile = Deno.makeTempDirSync({ dir: profiles })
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
      let stop = () => {
        if (!child.pid) return
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch (error) {
          if ((error as { code?: string }).code != 'ESRCH') throw error
        }
      }
      sessions.set(id, {
        send: (data) => {
          if (input.write(data + '\0')) return
          if (input.writableLength > MAX_FRAME) stop()
        },
        close: stop,
      })
      let decode = new StringDecoder('utf8')
      let buffer = ''
      output.on('data', (chunk) => {
        buffer += decode.write(chunk)
        let at: number
        while ((at = buffer.indexOf('\0')) >= 0) {
          if (!send({ kind: 'data', id, data: buffer.slice(0, at) })) {
            stop()
            return
          }
          buffer = buffer.slice(at + 1)
        }
        if (buffer.length > MAX_FRAME) stop()
      })
      input.on('error', stop)
      output.on('error', stop)
      child.on('error', () => console.error('Could not launch Chromium'))
      child.on('close', () => {
        stop()
        sessions.delete(id)
        Deno.removeSync(profile, { recursive: true })
        send({ kind: 'close', id })
      })
    }
    let ping = setInterval(() => {
      if (Date.now() - last > 60_000) socket.close()
      else if (socket.readyState == WebSocket.OPEN) socket.send('ping')
    }, 20_000)
    socket.onopen = () => {
      last = Date.now()
      ready()
    }
    socket.onmessage = ({ data }) => {
      last = Date.now()
      let message = packet(data)
      if (!message) return
      let { id } = message
      if (message.kind == 'open') start(id, message.hosts)
      else if (message.kind == 'data') sessions.get(id)?.send(message.data)
      else close(id)
    }
    socket.onclose = () => {
      clearInterval(ping)
      for (let session of sessions.values()) session.close()
      done()
    }
  })

let delay = 1_000
while (true) {
  await oneConnection(() => {
    delay = 1_000
    console.info('Browser machine connected')
  })
  await new Promise((done) => setTimeout(done, delay))
  delay = Math.min(30_000, delay * 2)
}
