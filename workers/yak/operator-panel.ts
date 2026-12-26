// An Operator panel's tickets and doors (@yaks/operator/panel-door), over this
// Worker's directory, browser sessions and pages.
import { type PanelDoors, panelDoors } from '@yaks/operator/panel-door'
import { appRoleFor, directoryAt } from './directory.ts'
import type { Env } from './env.ts'
import { sessionAt } from './session.ts'
import { held } from './browser-sessions.ts'

// The pages load when a panel first opens, not with an app's page.
let pages = () => import('./operator-page.ts')

let doors: PanelDoors<Env> = panelDoors<Env>({
  directory: (env) => directoryAt(env),
  session: (...asked) => sessionAt(...asked),
  held: (...asked) => held(...asked),
  standing: (...asked) => appRoleFor(...asked),
  page: async (...asked) => (await pages()).panelPage(...asked),
  requests: async (...asked) => (await pages()).operatorAnswer(...asked),
  store: async (...asked) => (await pages()).storeAnswer(...asked),
  task: async (...asked) => (await import('./tasks.ts')).tasksPage(...asked),
})
export let { startPanel, contentAccess, answerPanel } = doors
