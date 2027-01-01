/** What a stranger may be told a space is called. @module */
import { mode, reads } from '@yaks/member'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { PLATFORM_STORE } from '@yaks/platform/names'

type Listed = Pick<App, 'access' | 'store' | 'trashed' | 'version'> & {
  publishing?: App['publishing']
}

/** Whether a space's landing page lists any of `apps` to a stranger. */
export let listsAny = (apps: Listed[]): boolean =>
  apps.some((a) =>
    a.store != PLATFORM_STORE && !a.trashed &&
    (!!a.version || !!a.publishing?.length) && reads(mode(a.access), null)
  )

/** What a stranger who reaches a space some other way, such as by phone, is
 * told it is called: its front page's title where anyone may open that, else
 * what {@link strangerName} says. */
export let publicName = async (
  dir: Pick<Directory, 'live'>,
  space: Space,
): Promise<string | null> => {
  let home = (await dir.live(space)).find((a) => a.home)
  return home?.title && listsAny([home])
    ? home.title
    : await strangerName(dir, space)
}

/** The space's title where its landing page shows it to a stranger: it lists
 * an app to them, or its owner chose to show the name. Else null, so no
 * sign-in page or link preview says what the landing page keeps back. */
export let strangerName = async (
  dir: Pick<Directory, 'live'>,
  space: Space,
): Promise<string | null> =>
  space.publicName || listsAny(await dir.live(space))
    ? space.title || space.slug
    : null
