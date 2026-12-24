import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { fresh } from '@yaks/connector/address-arguments'
import type { Answer } from '@yaks/platform/app-answer'
import type { Who } from '@yaks/platform/caller'
import { META_STORE } from '@yaks/platform/directory-names'
import type { App, Space } from '@yaks/platform/directory-types'
import { restoredAddress, restoredWords } from './erase.ts'
import { goes, goesOn } from '@yaks/platform/trash-expiry'
import { appUrl, type Host } from '@yaks/platform/host'
import { owner } from '@yaks/platform/tool-reach'

/** Access to retained apps, their recoverable trash and the owner's confirmation door. */
export type Trash = {
  bin: (
    args: Comp,
    over?: boolean,
  ) => Promise<{ space: Space; app: App; who: Who }>
  discard: (space: Space, app: App, who: Who) => Promise<void>
  restore: (space: Space, app: App, who: Who, slug?: string) => Promise<App>
  sharedWords: (space: Space, app: App) => Promise<Record<string, string[]>>
  requestErasure: (space: Space, app: App) => Promise<string>
}

type Work = { site: Host; trash: Trash }

let discard = async ({ site, trash }: Work, args: Comp): Promise<Answer> => {
  let { space, app, who } = await trash.bin(args, true)
  if (app.store == META_STORE) {
    throw refuse('access', 'The platform directory cannot be deleted.')
  }
  let date = goesOn(app.trashed ?? { until: goes(Date.now()) })
  let undo = `app_restore(app: '${app.eid}') brings it back whole ` +
    (date
      ? `until ${date}, when it is erased for good.`
      : 'until an owner confirms permanent erasure.')
  if (app.trashed) {
    return {
      text: `${space.slug}/${app.slug} is already in the trash. ${undo}`,
      space,
    }
  }
  await trash.discard(space, app, who)
  return {
    text: `${space.slug}/${app.slug} is in the trash. ` +
      `${
        appUrl(space, app, site)
      } stops answering and its commands have gone with it; ` +
      `its slug is free immediately. Nothing it saved was touched. ${undo}`,
    space,
  }
}

let restore = async ({ site, trash }: Work, args: Comp): Promise<Answer> => {
  let { space, app, who } = await trash.bin(args, true)
  if (!app.trashed) {
    throw refuse(
      'conflict',
      `${space.slug}/${app.slug} is not in the trash — it is serving at ${
        appUrl(space, app, site)
      }`,
    )
  }
  let previous = app.slug
  app = await trash.restore(
    space,
    app,
    who,
    args.slug == null ? undefined : fresh(args.slug, 'slug'),
  )
  return {
    text: `${space.slug}/${app.slug} is back` +
      (app.version
        ? `: ${
          appUrl(space, app, site)
        } serves again and its tools are yours again. `
        : '. It has no live version yet. app_files lists its files and drafts. ') +
      'Everything it saved is where it was.' +
      restoredAddress(previous, app.slug) +
      restoredWords(app.slug, await trash.sharedWords(space, app)),
    space,
  }
}

let erase = async ({ trash }: Work, args: Comp): Promise<Answer> => {
  let { space, app } = owner(await trash.bin(args))
  if (!app.trashed) {
    throw refuse(
      'conflict',
      refusalWords(
        `${space.slug}/${app.slug} is not in the trash — an app is erased `,
        'only from the trash: ',
        commandRef('app_delete'),
        ' puts it there first',
      ),
    )
  }
  return {
    text:
      `${space.slug}/${app.slug}: ${await trash.requestErasure(space, app)}` +
      `\napp_restore(app: '${app.eid}') still brings it back until they press it.`,
    space,
  }
}

/** The declared operations on a retained app. */
export let runs = (work: Work, answer: (out: Answer) => Bundle[]): Runs => ({
  app_delete: async (call) => answer(await discard(work, argsOf(call))),
  app_restore: async (call) => answer(await restore(work, argsOf(call))),
  app_erase: async (call) => answer(await erase(work, argsOf(call))),
})
