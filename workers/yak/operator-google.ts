// The Google Calendar and Gmail tools (@yaks/connections/google-tools), over
// this Worker's directory and vault.
import * as google from '@yaks/connections/google-tools'
import { ctxOf, ownConnections, settling } from './connections.ts'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'

let over = <A extends unknown[], R>(
  run: (host: google.GoogleHost, ...args: A) => R,
) =>
(env: Env, ...args: A): R =>
  run({
    env,
    connections: ctxOf(env),
    get meta() {
      return meta(env)
    },
    own: (ctx, space) => ownConnections(env, ctx, space),
    settling: (owners, names) => settling(env, owners, names),
  }, ...args)

export let googleAccounts = over(google.googleAccounts)
export let googleTools = over(google.googleTools)
export let googleTold = over(google.googleTold)
export let connectionTools = over(google.connectionTools)
