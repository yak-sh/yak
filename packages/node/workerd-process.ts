// Processes on workerd, which starts none: it has no files, no other programs
// and no threads, so each use of one is refused. Streams, sockets, hashes and
// text formatting are its own.

import type * as node from './process.ts'
import { Absent, absent } from './absent.ts'
export type { ChildProcess } from './process.ts'

type Os = Pick<
  typeof node,
  'cpus' | 'hostname' | 'loadavg' | 'release' | 'uptime'
>
let os = absent<Os>('node:os')
let child = absent<Pick<typeof node, 'spawn' | 'spawnSync'>>(
  'node:child_process',
)

export * from './workerd-file.ts'
export let spawn: typeof node.spawn = child.spawn
export let spawnSync: typeof node.spawnSync = child.spawnSync
export let cpus: typeof node.cpus = os.cpus
export let hostname: typeof node.hostname = os.hostname
export let loadavg: typeof node.loadavg = os.loadavg
export let release: typeof node.release = os.release
export let uptime: typeof node.uptime = os.uptime
/** No signal has a number here. */
export let constants = { signals: {} } as typeof node.constants
/** This is never a thread some other started. */
export let parentPort: typeof node.parentPort = null
export type Worker = node.Worker
export let Worker = class {
  constructor() {
    throw new Absent('node:worker_threads Worker')
  }
} as unknown as typeof node.Worker
export { createHash } from 'node:crypto'
export { createConnection } from 'node:net'
/** No socket is listened on here. */
export let createServer = (() => {
  throw new Absent('node:net createServer')
}) as unknown as typeof node.createServer
export { Readable, Writable } from 'node:stream'
export { format, inspect } from 'node:util'
