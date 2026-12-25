/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
import { compose, facet } from './host.ts'
import { stacked } from './stack.ts'
import type { Tended } from './upkeep_thread.ts'
import { type Port, portLink } from '@yaks/sync/port'
import { encodeError } from '@yaks/threads/graph'

let stopping = new AbortController()
let link = portLink(self as unknown as Port, {
  receive: async (method, value) => {
    if (method == 'stop') return stopping.abort()
    if (method != 'run') throw new Error(`unknown upkeep request: ${method}`)
    let { config, path } = value as Tended
    let lent = path ? (await stacked(path)).lent : {}
    let host = await compose(config, ['graph'], facet, {
      ...lent,
      process: false,
    })
    try {
      await host.upkeep(stopping.signal, (error, work) => {
        void link.request(work, encodeError(error), { timeout: null })
      })
    } finally {
      await host.close()
    }
  },
})
