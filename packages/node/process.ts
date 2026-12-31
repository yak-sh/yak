// Processes on Node: the modules @yaks/process is written on. It takes this
// through `#platform` and is the only package that should.

export * from './file.ts'
export type { ChildProcess } from 'node:child_process'
export { spawn, spawnSync } from 'node:child_process'
export { createHash } from 'node:crypto'
export { createConnection, createServer } from 'node:net'
export { constants, cpus, hostname, loadavg, release, uptime } from 'node:os'
export { Readable, Writable } from 'node:stream'
export { format, inspect } from 'node:util'
export { parentPort, Worker } from 'node:worker_threads'
