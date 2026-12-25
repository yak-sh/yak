// The words of an app's uploads, exported as `@yaks/blob/upload-vocab`: the
// row a queued file waits in, which every app's store declares, and the
// declarations of `app_upload` and `app_upload_link` (./upload-tools.ts),
// which a config takes by name.
import type { VocabDoc } from '@yaks/vocab'
import pendingJson from './vocab/upload.vocab.json' with { type: 'json' }
import toolsJson from './vocab/upload-tools.vocab.json' with { type: 'json' }

/** `pending_upload` and `pending_upload_failed`. */
export let pendingDoc: VocabDoc = pendingJson as VocabDoc

/** The tools that keep an original file among an app's uploads. */
export let uploadToolsDoc: VocabDoc = toolsJson as VocabDoc
