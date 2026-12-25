// Directory helpers shared with platform consumers.
import { type Built, line } from '@yaks/query'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { type Host as HostEnv, mailFrom } from './host.ts'
import { storeName } from './names.ts'
import type { App, AppInfo, Space } from './directory-types.ts'

export let ranked = <T>(
  items: T[],
  app = (t: T) => t as Pick<AppInfo, 'untrashed' | 'born'>,
): T[] => {
  let since = (t: T) => {
    let a = app(t)
    return a.untrashed?.at || a.born || ''
  }
  return items.toSorted((a, b) => since(a).localeCompare(since(b)))
}

export type Walk = { path: Built; eid: Promise<string> }
export let walkTo = (slug: string, eid: string | Promise<string>): Walk => ({
  path: line`.space.slug=${slug}`,
  eid: Promise.resolve(eid),
})

export let scriptOf = (space: Space, app: App): string =>
  app.script ?? storeName(space, app)

export let trashAdvice = (
  at?: string | null,
  eid?: string,
): ReturnType<typeof refusalWords> => {
  let [space, app] = at?.split('/') ?? []
  return app
    ? refusalWords(
      `${at} is in the trash — `,
      commandRef('app_restore', { space, app: eid ?? app }),
      ' brings it back',
    )
    : refusalWords(
      'this app is in the trash — ',
      commandRef('app_list'),
      ' lists the trash, and ',
      commandRef('app_restore'),
      ' brings an app back',
    )
}

export let releaseOf = (app: App): string =>
  app.declaration ?? String(app.version ?? 0)

export let mailbox = (space: Space, app: App, env: HostEnv = {}): string =>
  mailFrom(space.slug, app.home ? null : app.slug, env)
