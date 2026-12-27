// What this Worker lends the hourly meter and the storage ceilings
// (@yaks/billing/usage): its directory, bucket, letters, Operators and
// payment provider.
import * as usage from '@yaks/billing/usage'
import type { UsageHost } from '@yaks/billing/usage'
import * as dirPart from './directory.ts'
import { directory, stamp, stampInPages } from './directory.ts'
import { bound, type Env } from './env.ts'
import { letterRows } from './mail-host.ts'
import { meta } from './speaks.ts'

let usageAt = (env: Env): UsageHost => ({
  env,
  directory: () => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
  graph: () => meta(env),
  stamp: (mutation) => stamp(env, mutation),
  stampInPages: (rows) => stampInPages(env, rows, { stamp: false }),
  letterRows: (letter) => letterRows(letter, env),
  objectOf: (store) => String(env.STORE.idFromName(store)),
  told: async (space, telling) =>
    (await import('./build-door.ts')).recordEvent(env, space, telling),
  bill: async (spaces, now) =>
    (await import('./billing.ts')).bill(env, spaces, now),
})

let at =
  <A extends unknown[], R>(run: (host: UsageHost, ...args: A) => R) =>
  (env: Env, ...args: A): R => run(usageAt(env), ...args)

export let reading = at(usage.reading)
export let metered = at(usage.metered)
export let full = at(usage.full)
export let fullFiles = at(usage.fullFiles)
export let fullAt = at(usage.fullAt)
export let mediaRoom = at(usage.mediaRoom)
