// The work the directory's connection effects ask of this Worker, which holds
// the vault (@yaks/directory/connection-work).
import { connectionWorks } from '@yaks/directory/connection-work'
import { previewScripts } from '@yaks/release/preview-scripts'
import { ctxOf, rebind } from './connections.ts'
import { directory, fetch } from './directory.ts'
import type { Env } from './env.ts'
import { letterRows } from './mail-host.ts'
import { erasuresOf, meta } from './speaks.ts'

export let connectionWork = connectionWorks<Env>({
  ctxOf,
  rebind,
  letterRows,
  erasuresOf,
  previewScripts,
  meta: (env) => meta(env),
  directory: (env) => directory({ fetch: (req) => fetch(req, env) }),
  pollMailbox: async (...asked) =>
    (await import('./mail-arrivals.ts')).pollMailbox(...asked),
})
