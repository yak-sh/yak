// The component declarations, and nothing else: the module a server or a
// browser page imports at `@yaks/platform/vocab`. It reaches no storage, no SQL
// and no runtime, so a browser tab loading this vocabulary loads nothing else.

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import { docs as hosted } from './app-vocab.ts'
import { docs as letters } from '@yaks/mail/letters-vocab'
import { docs as outreach } from '@yaks/mail/outreach-vocab'
import { docs as refusals } from '@yaks/tracker/refusals-vocab'
import manifest from './package.json' with { type: 'json' }

/** The platform vocabulary, in the form `loadVocab` accepts. */
export let platformDoc: VocabDoc = doc as VocabDoc

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [platformDoc]

/** The words of a store the platform hosts, taken by name: `blob`, `error` and
 * `web` are other packages' words where this package is listed whole, and only
 * the directory keeps the letters, outreach trials and refusal report. */
export let named: VocabDoc[] = [
  ...hosted,
  ...letters,
  ...outreach,
  ...refusals,
]
