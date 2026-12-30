import {
  listed,
  proposed,
  type Proposing,
  reviewed,
} from './app-proposal-tool.ts'
import { transferred } from '@yaks/directory/app-transfer-tool'
import {
  machined,
  shellArgs,
  shellRecovered,
  writeRecovered,
} from '@yaks/sandbox/sandbox-tools'
import { preview, type Previews } from './app-preview-tool.ts'
import { tested } from './app-test-tool.ts'
import { appFiles, type Filing } from './app-files-tool.ts'
import { type Sandboxed, ship } from './app-ship-tool.ts'
import { deploy, type Deploying, recovered } from './app-deploy-tool.ts'
import { made } from './app-new-tool.ts'
import { type Diagnostics, errors } from '@yaks/tracker/app-errors-tool'
import { settings } from './app-settings-tool.ts'
import type { Payments } from '@yaks/host/payments'
import type { joinErrors } from '@yaks/store/manifest'
import type { App, Preview } from '@yaks/platform/directory-types'
import { type Releases, rollback } from './app-rollback-tool.ts'
import * as trash from '@yaks/directory/app-trash-tools'
import { list, type Listings } from '@yaks/directory/app-list-tool'
import type { Actor, Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { text } from '@yaks/tools/arguments'
import { saying } from '@yaks/tools/value'
import { toBase64 } from '@yaks/fp'
import { uploadBytes } from '@yaks/blob/upload-read'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/directory/directory'
import type { Space } from '@yaks/platform/directory-types'
import type { AppAt, Reach } from '@yaks/platform/tool-reach'
import { attachmentText } from '@yaks/connector/attachment-text'
import { versions } from './app-versions-tool.ts'
import { restore } from '@yaks/store/store-restore-tool'
import type { Restorable } from '@yaks/store/store-recovery'
import type { Host } from '@yaks/platform/host'
import type { Releasing } from './app-release.ts'
import type { Drafting } from './draft-files.ts'
import type { Offered } from '@yaks/selling/purchases'
import type { Ledger } from '@yaks/platform/directory-types'
import type { Clock } from '@yaks/fp'

export type { Answer } from '@yaks/platform/app-answer'
import type { Answer } from '@yaks/platform/app-answer'

/** What a host lends the tools that make an app, or take a release of
 * another's. */
export type Making = {
  /** the tool call being answered, whose writes share one draft */
  call?: string
  /** an app its caller paid for before its offer was withdrawn */
  sold?: Offered
  clock?: Clock
  release: () => Promise<Releasing>
  /** what writing a draft takes, over `directory` where it is given */
  drafting: (directory?: Directory) => Promise<Drafting>
  /** read the directory afresh after a write */
  renew: () => void
  /** hears the app a call made */
  entered?: (app: App) => void
  /** start the store of this name before it is asked anything */
  start: (store: string) => void
  /** the site a space's new apps are previews of, if any */
  previewing: (space: Space) => Preview | null
  /** the roles an app defines, as its store holds them */
  roles: (space: Space, app: App) => Promise<Bundle[]>
  /** where browsers' visits to published apps are kept */
  visits: Ledger
  /** the connections a copy asks for, as the app it came from has them */
  carried: (
    space: Space,
    copy: { eid: string; slug: string },
    source: string,
  ) => Promise<{ asks: Bundle[]; said: string }>
  /** record an app's releases from its Git history, with their messages */
  imported: (app: string) => Promise<unknown>
  /** the agent's task a release belongs to: what it still lacks, and the
   * release kept on it (@yaks/operator/app-working) */
  task?: {
    ready: (
      at: { space: Space; app: App; who: Who },
      message?: string,
    ) => Promise<{ lacks?: string; title?: string }>
    released: (
      at: { space: Space; app: App; who: Who },
      release: { commit?: string; message?: string },
    ) => Promise<void>
  }
  /** note the first app a person made */
  first: () => Promise<void>
}

/** What `app_set` and `app_files` ask of the gallery, lent by the host out of
 * @yaks/gallery, which publishes and lists. */
export type Showcase = {
  /** who lists this app unreviewed, for `review: false`, else null */
  skipping: (
    reach: Pick<Reach, 'admin'>,
    args: Comp,
  ) => Promise<Actor | null>
  /** ask for the app to be listed, answering where it stands */
  ask: (space: Space, app: App, skip: Actor | null) => Promise<string>
  /** take the app out, answering where it stands, or null where it was not
   * in and was not asking */
  withdraw: (app: App) => Promise<string | null>
  /** refuse a `submission` that is no longer the one waiting */
  expecting: (app: App, submission: unknown) => void
}

/** App tools act in the caller's directory. Browser runs, compilation and
 * irreversible operations are still supplied by the host that serves them. */
export type AppWork = {
  person: string
  instrument?: string
  site: Host
  directory: Pick<
    Directory,
    | 'app'
    | 'apps'
    | 'deployAt'
    | 'offers'
    | 'owners'
    | 'platform'
    | 'space'
    | 'stamp'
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
  showcase: Showcase
  trash: trash.Trash
  diagnostics: Diagnostics<AppAt>
  reported: (space?: Space) => void
}

/** An app operation's answer, as the call that asked for it. */
export let answer = (
  { text, value, heard, space, images }: Answer,
  work: AppWork,
): Bundle[] => {
  work.reported(space)
  let [said] = saying(text, value, heard)
  return [
    images ? { ...said, output: { ...value ? { value } : {}, images } } : said,
  ]
}

/** Implement the app tools over the caller's reach. */
export let runs = (
  _: unknown,
  { reach, apps }: { reach: Reach; apps: AppWork },
): Runs => ({
  ...trash.runs(apps, (out) => answer(out, apps)),
  app_deploy: async (call) =>
    answer(await deploy(reach, apps, argsOf(call)), apps),
  app_errors: async (call) =>
    answer(await errors(reach, apps.diagnostics, argsOf(call)), apps),
  app_files: async (call) =>
    answer(await appFiles(reach, apps, argsOf(call)), apps),
  store_restore: async (call) =>
    answer(await restore(reach, apps, argsOf(call)), apps),
  app_list: async (call) => answer(await list(reach, apps, argsOf(call)), apps),
  app_new: async (call) => answer(await made(reach, apps, argsOf(call)), apps),
  app_transfer: async (call) =>
    answer(await transferred(reach, apps, argsOf(call)), apps),
  app_preview: async (call) => answer(await preview(apps, argsOf(call)), apps),
  app_propose: async (call) =>
    answer(await proposed(reach, apps, argsOf(call)), apps),
  app_proposals: async (call) =>
    answer(await listed(reach, apps, argsOf(call)), apps),
  app_proposal_review: async (call) =>
    answer(await reviewed(reach, apps, argsOf(call)), apps),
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
    let id = text(args.attachment, 'attachment')
    let app = args.app == null ? undefined : await reach.rows(args)
    let { space, who } = app ?? await reach.space(args, true)
    let bytes = app
      ? await uploadBytes(app, id)
      : await apps.attachmentBytes(space, id, who)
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
