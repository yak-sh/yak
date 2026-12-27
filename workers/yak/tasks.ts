// A space's Tasks page (@yaks/operator/tasks-page), over this Worker's stores.
import { tasksPages } from '@yaks/operator/tasks-page'
import { storeTaskCall, storeTaskQuery } from './build-door.ts'
import type { Env } from './env.ts'
import { nothingHere } from '@yaks/site/status-pages'

export let tasksPage = tasksPages<Env>({
  query: (...asked) => storeTaskQuery(...asked),
  add: (...asked) => storeTaskCall(...asked),
  nothingHere: (env) => nothingHere(env),
})
