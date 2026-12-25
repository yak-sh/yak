// What this Worker lends the page cache (@yaks/serving/page-cache).
import { scheduleUse } from '@yaks/directory/used'
import { type PageCache, pageCache } from '@yaks/serving/page-cache'
import { wake } from '@yaks/store/starting'
import type { Env } from './env.ts'
import { lentStore } from './machine.ts'
import { viewed } from './views.ts'

export let { shown, asked, data }: PageCache<Env> = pageCache<Env>({
  viewed,
  used: (env, app) => scheduleUse(lentStore(env), app),
  wake: (env, store) => wake(lentStore(env), store),
})
