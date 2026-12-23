import { type Diagnostics, errors } from './app-errors-tool.ts'
import { type Releases, rollback } from './app-rollback-tool.ts'
import * as gallery from './gallery-tools.ts'
import * as trash from './app-trash-tools.ts'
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
      | 'deployIndex'
      | 'deploysAt'
      | 'switches'
      | 'writers'
      | 'galleryListings'
      | 'restores'
    >
  operatorRecovery: (space: string) => Restorable
  recordRestore: (rows: Bundle[]) => Promise<void>
  refreshServing: (app: string) => Promise<unknown>
  attachmentBytes: (space: Space, id: string, who: Who) => Promise<Uint8Array>
  releases: Releases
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
  app_errors: async (call) =>
    answer(await errors(reach, apps.diagnostics, argsOf(call)), apps),
  store_restore: async (call) =>
    answer(await restore(reach, apps, argsOf(call)), apps),
  gallery_search: async (call) =>
    saying(await searched(apps.directory, argsOf(call), apps.site)),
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
