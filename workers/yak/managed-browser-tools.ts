// Lend the managed browser tools' reach (@yaks/connector/browser-reach) this
// Worker's sign-ins, browser machines and attachments.
import { browserReach } from '@yaks/connector/browser-reach'
import { browserMachine } from './browser-machines.ts'
import { ctxOf } from './connections.ts'
import type { Env } from './env.ts'
import {
  browserLogin,
  browserLogins,
  migrateBrowserSignIns,
} from './managed-browser.ts'

export let browserHost = browserReach<Env>({
  browserLogin: (...args) => browserLogin(...args),
  browserLogins: (...args) => browserLogins(...args),
  migrateBrowserSignIns: (...args) => migrateBrowserSignIns(...args),
  read: (env) => ctxOf(env).graph.read,
  machine: (env, dir, space) => browserMachine(env, dir, space),
  keep: async (env, space, person, { name, type, bytes }, call) => {
    let { keepFile } = await import('./channels-host.ts')
    let { resultFile } = await import('./build-door.ts')
    let file = await keepFile(env, space, name, type, bytes)
    await resultFile(env, space, person, file, call)
    return file
  },
})
