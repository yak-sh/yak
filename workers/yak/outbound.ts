// Apps' calls to outside services (@yaks/platform/outbound), over this
// Worker's directory and connections.
import { outbounds } from '@yaks/platform/outbound'
import { ctxOf } from './connections.ts'
import * as dir from './directory.ts'
import { bound, type Env } from './env.ts'
import { meta } from './speaks.ts'

export let {
  egressOf,
  outbound,
  scriptOutbound,
  fromMachine,
  fromBox,
  fromApp,
  envDoor,
  fetchDoor,
} = outbounds<Partial<Env> & Pick<Env, 'STORE'>>({
  meta,
  ctxOf,
  directory: (env) => dir.directoryOf(env.STORE),
  serves: (env, hostname) =>
    dir.directory(bound(env.DIRECTORY, dir.fetch, env as Env))
      .serves(hostname),
})
