// Lend an app's commands (@yaks/connector/app-command-run) this Worker's
// declarations, app workers and record of customers.
import { appCommands } from '@yaks/connector/app-command-run'
import { storeCommands } from '@yaks/connector/store-commands'
import type { App } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import { remember } from '@yaks/selling/customers'
import { caught } from '@yaks/workerd/defects'
import { declarationOf, toolsOf } from './declaration.ts'
import { commandWorker, workerBreak } from './dispatch.ts'
import type { Env } from './env.ts'
import { ledgerOf } from './visit.ts'

export { toolsOf }

// What this isolate has already kept of each directory's customers.
let kept = new WeakMap<object, Set<string>>()

/** Somebody with no seat used the app: keep them as its customer
 * (@yaks/selling/customers), so their assistant is offered what it opens to
 * them. What they did has happened, so a failure here is only reported. */
export let usedBy = async (env: Env, app: App, who: Who) => {
  if (!env.STORE) return
  let known = kept.get(env.STORE) ?? new Set<string>()
  kept.set(env.STORE, known)
  try {
    await remember(ledgerOf(env), known, app.eid, who)
  } catch (error) {
    caught(error, { request: 'remember an app customer', app: app.slug })
  }
}

export let { commandsIn, commandAt, commandIn } = appCommands<Env>({
  tools: toolsOf,
  declaration: declarationOf,
  worker: commandWorker,
  broke: workerBreak,
  used: usedBy,
})

/** The commands an app's store owes, run here. */
export let commanding = storeCommands<Env>(commandAt)
