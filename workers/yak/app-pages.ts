// What yaks.app lends an app's pages (@yaks/serving/app-pages).
import { appPages } from '@yaks/serving/app-pages'
import type { Env } from './env.ts'
import { nothingHere } from '@yaks/site/status-pages'

export let { asset, kept, nothingAt, refresh, reported, woven } = appPages<Env>(
  {
    nothingHere,
    pack: async (env, roots, assets) =>
      (await import('@yaks/release/compiler')).pagePack(env, roots, assets),
    stale: async (env, source) =>
      (await import('@yaks/release/stale')).stale(env, source),
    remake: async (env, job) => (await import('./remake.ts')).ask(env, job),
  },
)
