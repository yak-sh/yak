// HTTP with a connection pool its caller owns: what @yaks/process's `./http`
// and `./bridge` are written on. Apart from ./process.ts, since undici is about
// 100 files that only a first request needs.

export type { Dispatcher } from 'undici'
export { Agent, fetch, WebSocket } from 'undici'
