import {
  listed,
  proposed,
  type Proposing,
  reviewed,
} from './app-proposal-tool.ts'
import { transferred } from './app-transfer-tool.ts'
import {
  machined,
  shellArgs,
  shellRecovered,
  writeRecovered,
} from './sandbox-tools.ts'
import { preview, type Previews } from './app-preview-tool.ts'
import { tested } from './app-test-tool.ts'
import { appFiles, type Filing } from './app-files-tool.ts'
import { type Sandboxed, ship } from './app-ship-tool.ts'
import { deploy, type Deploying, recovered } from './app-deploy-tool.ts'
import type { Making } from './app-copies.ts'
import { installed } from './app-install-tool.ts'
import { made } from './app-new-tool.ts'
import { updated } from './app-update-tool.ts'
import { type Diagnostics, errors } from './app-errors-tool.ts'
import { publish } from './app-publish-tool.ts'
import { settings } from './app-settings-tool.ts'
import type { Payments } from '@yaks/host/payments'
import type { joinErrors } from './manifest.ts'
import type { App } from './directory-types.ts'
import { type Releases, rollback } from './app-rollback-tool.ts'
import * as gallery from './gallery-tools.ts'
import * as trash from './app-trash-tools.ts'
import { list, type Listings } from './app-list-tool.ts'
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { text } from '@yaks/tools/arguments'
import { type Image, saying } from '@yaks/tools/value'
import { toBase64 } from '@yaks/fp'
import type { Who } from './caller.ts'
import type { Directory } from './directory.ts'
import type { Space } from './directory-types.ts'
import type { Reach } from './tool-reach.ts'
import { attachmentText } from './attachment-text.ts'
import { versions } from './app-versions-tool.ts'
import { restore } from './store-restore-tool.ts'
import type { Restorable } from './store-recovery.ts'
import { searched } from './gallery-listings.ts'
import type { Host } from './host.ts'

/** Answer from an app operation, before the door appends space news. */
export type Answer = {
  text: string
  space?: Space
  value?: Comp
  heard?: true
  images?: Image[]
}

/** App tools act in the caller's directory. Browser runs, compilation and
 * irreversible operations are still supplied by the host that serves them. */
export type AppWork = {
  person: string
  instrument?: string
  site: Host
  directory:
    & gallery.GalleryWork['directory']
    & Pick<
      Directory,
      | 'app'
      | 'apply'
      | 'claimApp'
      | 'deployIndex'
      | 'deploysAt'
      | 'switches'
      | 'writers'
      | 'former'
      | 'galleryListings'
      | 'home'
      | 'listing'
      | 'listingIn'
      | 'nameAt'
      | 'own'
      | 'restores'
      | 'sampleRuns'
    >
  operatorRecovery: (space: string) => Restorable
  recordRestore: (rows: Bundle[]) => Promise<void>
  refreshServing: (app: string) => Promise<unknown>
  attachmentBytes: (space: Space, id: string, who: Who) => Promise<Uint8Array>
  /** the words an app's live release declares itself */
  definitions: (
    space: Space,
    app: App,
  ) => Promise<Parameters<typeof joinErrors>[1]>
  payments: () => Promise<Pick<Payments, 'name' | 'shops'>>
  /** read the app and the caller's standing again after a directory write,
   * where the host's `directory` answers one snapshot */
  reacquire?: (
    space: Space,
    app: Pick<App, 'eid'>,
    over: boolean,
  ) => Promise<{ space: Space; app?: App; who: Who }>
  filing: Filing
  previews: Previews
  /** the directory opened afresh: a transfer moves an app out from under a
   * snapshot of it */
  transfers: Directory
  proposing: Proposing
  listings: Listings
  sandbox: Sandboxed
  releases: Releases
  making: Making
  deploying: Deploying
  gallery: gallery.Gallery
  trash: trash.Trash
  diagnostics: Diagnostics
  reported: (space?: Space) => void
}

let answer = (
  { text, value, heard, space, images }: Answer,
  work: AppWork,
): Bundle[] => {
  work.reported(space)
  let [said] = saying(text, value, heard)
  return [
    images ? { ...said, output: { ...value ? { value } : {}, images } } : said,
  ]
}

/** Implement the app and gallery tools over the caller's reach. */
export let runs = (
  _: unknown,
  { reach, apps }: { reach: Reach; apps: AppWork },
): Runs => ({
  ...trash.runs(apps, (out) => answer(out, apps)),
  ...gallery.runs(reach, apps, (out) => answer(out, apps)),
  app_deploy: async (call) =>
    answer(await deploy(reach, apps, argsOf(call)), apps),
  app_errors: async (call) =>
    answer(await errors(reach, apps.diagnostics, argsOf(call)), apps),
  app_files: async (call) =>
    answer(await appFiles(reach, apps, argsOf(call)), apps),
  store_restore: async (call) =>
    answer(await restore(reach, apps, argsOf(call)), apps),
  gallery_search: async (call) =>
    saying(await searched(apps.directory, argsOf(call), apps.site)),
  app_install: async (call) =>
    answer(await installed(reach, apps, argsOf(call)), apps),
  app_list: async (call) => answer(await list(reach, apps, argsOf(call)), apps),
  app_new: async (call) => answer(await made(reach, apps, argsOf(call)), apps),
  app_transfer: async (call) =>
    answer(await transferred(reach, apps, argsOf(call)), apps),
  app_update: async (call) =>
    answer(await updated(reach, apps, argsOf(call)), apps),
  app_preview: async (call) => answer(await preview(apps, argsOf(call)), apps),
  app_propose: async (call) =>
    answer(await proposed(reach, apps, argsOf(call)), apps),
  app_proposals: async (call) =>
    answer(await listed(reach, apps, argsOf(call)), apps),
  app_proposal_review: async (call) =>
    answer(await reviewed(reach, apps, argsOf(call)), apps),
  app_publish: async (call) =>
    answer(await publish(reach, apps, argsOf(call)), apps),
  app_set: async (call) =>
    answer(await settings(reach, apps, argsOf(call)), apps),
  sandbox_exec: async (call) =>
    answer(await machined(reach, apps, 'shell', shellArgs(argsOf(call))), apps),
  sandbox_read: async (call) =>
    answer(await machined(reach, apps, 'read', argsOf(call)), apps),
  sandbox_shell: async (call) =>
    answer(await machined(reach, apps, 'shell', argsOf(call)), apps),
  sandbox_stop: async (call) =>
    answer(await machined(reach, apps, 'stop', argsOf(call)), apps),
  sandbox_wait: async (call) =>
    answer(await machined(reach, apps, 'wait', argsOf(call)), apps),
  sandbox_write: async (call) =>
    answer(await machined(reach, apps, 'write', argsOf(call)), apps),
  sandbox_ship: async (call) =>
    answer(await ship(reach, apps, argsOf(call)), apps),
  app_test: async (call) =>
    answer(await tested(reach, apps, argsOf(call)), apps),
  app_rollback: async (call) =>
    answer(await rollback(reach, apps, argsOf(call)), apps),
  app_versions: async (call) =>
    answer(await versions(reach, apps, argsOf(call)), apps),
  attachment_read: async (call) => {
    let args = argsOf(call)
    let { space, who } = await reach.space(args, true)
    let bytes = await apps.attachmentBytes(
      space,
      text(args.attachment, 'attachment'),
      who,
    )
    let binary = args.encoding == 'base64'
    return answer({
      text: `Read ${bytes.byteLength} bytes${binary ? '' : ' of UTF-8 text'}.`,
      space,
      value: binary
        ? { base64: toBase64(bytes) }
        : { text: attachmentText(bytes) },
    }, apps)
  },
})

/** How an interrupted call of these tools ended, where their records say. */
export let recovers = (
  _: unknown,
  { reach, apps }: { reach: Reach; apps: AppWork },
): Runs => ({
  app_deploy: async (call) => {
    let said = await recovered(reach, apps, argsOf(call))
    return said ? answer(said, apps) : []
  },
  // A run changes nothing it keeps, so an interrupted one runs again.
  app_test: async (call) =>
    answer(await tested(reach, apps, argsOf(call)), apps),
  sandbox_exec: async (call) => {
    let said = await shellRecovered(reach, apps, shellArgs(argsOf(call)))
    return said ? answer(said, apps) : []
  },
  sandbox_shell: async (call) => {
    let said = await shellRecovered(reach, apps, argsOf(call))
    return said ? answer(said, apps) : []
  },
  sandbox_write: async (call) => {
    let said = await writeRecovered(reach, apps, argsOf(call))
    return said ? answer(said, apps) : []
  },
})
