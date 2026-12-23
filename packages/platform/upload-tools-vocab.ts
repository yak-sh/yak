// The declarations of `app_upload` and `app_upload_link`, plugin
// `yak/upload`'s: an original file kept among an app's uploads.
import type { VocabDoc } from '@yaks/vocab'
import uploadJson from './vocab/upload-tools.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [uploadJson as VocabDoc]
