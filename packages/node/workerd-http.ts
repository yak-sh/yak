// A pool of connections on workerd, which keeps its own: a Worker's requests go
// through its global `fetch`, so each use of a pool is refused.

import type * as node from './http.ts'
import { Absent } from './absent.ts'
export type { Dispatcher } from './http.ts'

let refused = (name: string) =>
  class {
    constructor() {
      throw new Absent(`undici ${name}`)
    }
  }

export type Agent = node.Agent
export let Agent = refused('Agent') as unknown as typeof node.Agent
export type WebSocket = node.WebSocket
export let WebSocket = refused('WebSocket') as unknown as typeof node.WebSocket
export let fetch: typeof node.fetch = () =>
  Promise.reject(new Absent('undici fetch'))
