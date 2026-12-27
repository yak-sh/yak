// The Worker's bindings for reading an upload (@yaks/documents/document-convert):
// account metering, the PDF rasterizer and conversion through Workers AI.
import { requestTimedOut } from '@yaks/workers-ai'
import { markdown } from '@yaks/workers-ai/documents'
import { converted, VISION } from '@yaks/documents/document-convert'
import type { Converter, Extractor } from '@yaks/documents/document-index'
import type { Space } from '@yaks/platform/directory-types'
import type { Stored } from './facets/store.ts'
import { directoryOf } from './directory.ts'
import { metered } from './metered.ts'
import { keyed } from './platform-keys.ts'
import { observer } from '@yaks/workerd/defects'

export let extractor = (
  env: Stored['env'],
  space: Space,
  body: ArrayBuffer | (() => Promise<ReadableStream<Uint8Array>>),
  name: string,
  mime?: string,
): Extractor =>
  converted({
    // PDFium lives in the raster Worker, so no Store holds it.
    raster: env.RASTER,
    ask: async (input) =>
      await metered(await keyed(env), () => Promise.resolve(space))
        .run(VISION, input),
    markdown: (name, file) => markdown(env.AI, name, file, observer()),
    timedOut: requestTimedOut,
  }, { name, mime, body })

/** A store's converter, metered to the app's space. */
export let converter =
  (at: Stored): Converter => async ({ body, name, mime }) => {
    let { env, app } = at
    let found = env.STORE && app && await directoryOf(env.STORE).appAt(app)
    if (!found) throw new Error('Document extraction has no account')
    return extractor(env, found.space, body, name, mime)
  }
