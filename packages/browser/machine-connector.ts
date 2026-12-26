// The machine runs only this connector and its isolated Chrome processes.
import { type ChildProcess, spawn } from 'node:child_process'
import { sentOnce } from '@yaks/outside/http'
import process from 'node:process'
import type { Duplex } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import {
  browserHosts,
  EXTENSION_DOWNLOAD,
  MACHINE_BROWSER_PROTOCOL,
  MACHINE_CAPACITY,
  MAX_FRAME,
  type Packet,
  packet,
  redial,
  refusedBy,
} from './machine-wire.ts'
import { machinePool } from './machine-pool.ts'
import { extensionFiles, MAX_EXTENSION } from './machine-extension.ts'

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

// The build is fetched and unpacked for each run that names it, so a run
// never sees another run's extension or its storage.
let unpacked = async (
  address: string,
  profile: string,
  signal: AbortSignal,
) => {
  let response = await sentOnce('extension')(address, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(EXTENSION_DOWNLOAD)]),
  })
  if (!response.ok || !response.body) {
    throw new Error(`Extension build returned HTTP ${response.status}`)
  }
  let chunks: Uint8Array[] = []
  let size = 0
  for await (let chunk of response.body) {
    size += chunk.length
    if (size > MAX_EXTENSION) throw new Error('Extension build is too large')
    chunks.push(chunk)
  }
  let zip = new Uint8Array(size)
  chunks.reduce((at, chunk) => (zip.set(chunk, at), at + chunk.length), 0)
  let directory = profile + '/extension'
  for (let { path, data } of await extensionFiles(zip)) {
    signal.throwIfAborted()
    let file = directory + '/' + path
    await Deno.mkdir(file.slice(0, file.lastIndexOf('/')), { recursive: true })
    await Deno.writeFile(file, data)
  }
  return directory
}

let launch = (
  hosts: string[],
  receive: (data: string) => void,
  ended: (reason?: 'extension') => void,
  extension?: string,
) => {
  let started = performance.now()
  let profile = Deno.makeTempDirSync({ dir: profiles })
  let directory = performance.now()
  let child: ChildProcess | undefined
  let input: Duplex | undefined
  let waiting: string[] = []
  let stopping = false
  let loading = new AbortController()
  let discard = (reason?: 'extension') => {
    try {
      Deno.removeSync(profile, { recursive: true })
    } finally {
      ended(reason)
    }
  }
  let stop = () => {
    if (stopping) return
    stopping = true
    if (!child?.pid) {
      loading.abort()
      return
    }
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch (error) {
      if ((error as { code?: string }).code != 'ESRCH') throw error
    }
  }
  let ready = false
  let send = (data: string) => {
    if (!input) {
      waiting.push(data)
      return
    }
    if (!input.write(data + '\0') && input.writableLength > MAX_FRAME) stop()
  }
  let run = (unpacked?: string) => {
    if (stopping) return discard()
    let prepared = performance.now()
    child = spawn(chrome, [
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
      ...unpacked
        ? [
          '--disable-extensions-except=' + unpacked,
          '--load-extension=' + unpacked,
        ]
        : [],
      'about:blank',
    ], {
      detached: true,
      env: { HOME: profile, PATH: '/usr/bin:/bin' },
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    })
    input = child.stdio[3] as Duplex
    let output = child.stdio[4] as Duplex
    let spawned = performance.now()
    child.once('spawn', () => spawned = performance.now())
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
            `Chromium ready: profile directory ${ms(directory - started)} ms, ${
              unpacked ? `extension ${ms(prepared - directory)} ms, ` : ''
            }spawn ${ms(spawned - prepared)} ms, profile load and DevTools ${
              ms(performance.now() - spawned)
            } ms`,
          )
        } else receive(data)
      }
      if (buffer.length > MAX_FRAME) stop()
    })
    input.on('error', stop)
    output.on('error', stop)
    child.on('error', () => console.error('Could not launch Chromium'))
    child.on('close', () => {
      stop()
      discard()
    })
    // Process startup is complete when its browser-level pipe answers. This
    // request is consumed here, before the relay sees it.
    send(JSON.stringify({ id: 0, method: 'Browser.getVersion' }))
    for (let data of waiting.splice(0)) send(data)
  }
  if (!extension) run()
  else {
    unpacked(extension, profile, loading.signal).then(run, () => {
      let reason: 'extension' | undefined = stopping ? undefined : 'extension'
      if (reason) {
        console.error('Could not download or unpack the extension build')
      }
      stopping = true
      discard(reason)
    })
  }
  return { send, close: stop, ready: () => ready }
}

// Answers whether the server refused the connection.
let oneConnection = (ready: () => void) =>
  new Promise<boolean>((done) => {
    let refused = false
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
      (id, reason) => send({ kind: 'close', id, reason }),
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
        let state = pool.start(id, message.hosts, message.extension)
        if (state) console.info(`Browser run allocated from Chromium ${state}`)
      } else if (message.kind == 'data') pool.send(id, message.data)
      else pool.close(id)
    }
    socket.onerror = (event) => {
      refused = refusedBy((event as ErrorEvent).message ?? '')
      if (refused) console.error('yaks.app refused this browser machine')
    }
    socket.onclose = () => {
      clearInterval(ping)
      pool.stop()
      done(refused)
    }
  })

let delay = 1_000
while (true) {
  let refused = await oneConnection(() => {
    delay = 1_000
  })
  await new Promise((done) => setTimeout(done, delay))
  delay = redial(delay, refused)
}
