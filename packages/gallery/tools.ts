// The `yak/gallery` tools facet: publishing an app for other spaces, finding
// one, installing and updating a copy, and the gallery's reviews.
import type { Runs } from '@yaks/graph/tools'
import { argsOf } from '@yaks/graph/call'
import { answer, type AppWork } from '@yaks/platform/app-tools'
import type { Reach } from '@yaks/platform/tool-reach'
import { saying } from '@yaks/tools/value'
import { installed } from './app-install-tool.ts'
import { publish } from './app-publish-tool.ts'
import { updated } from './app-update-tool.ts'
import { searched } from './gallery-listings.ts'
import * as gallery from './gallery-tools.ts'

/** What these tools work over: the app tools' work, and the gallery's. */
export type Publishing = AppWork & gallery.GalleryWork

/** Implement the publishing and gallery tools over the caller's reach. */
export let runs = (
  _: unknown,
  { reach, apps }: { reach: Reach; apps: Publishing },
): Runs => ({
  ...gallery.runs(reach, apps, (out) => answer(out, apps)),
  gallery_search: async (call) =>
    saying(await searched(apps.directory, argsOf(call), apps.site)),
  app_install: async (call) =>
    answer(await installed(reach, apps, argsOf(call)), apps),
  app_update: async (call) =>
    answer(await updated(reach, apps, argsOf(call)), apps),
  app_publish: async (call) =>
    answer(await publish(reach, apps, argsOf(call)), apps),
})
