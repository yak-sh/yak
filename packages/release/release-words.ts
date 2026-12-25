// What a release decides of an app's manifest before it tells the store.
import { digest } from '@yaks/graph/sha256'
import { componentsOf } from '@yaks/store/manifest-words'
import { refuse } from '@yaks/tools/arguments'
import { TOOLS_EXAMPLE } from '@yaks/tools/declared'
import type { VocabDoc } from '@yaks/vocab'

/** Refuse a release whose files still declare commands apart from the
 * manifest, where they would be left unread. */
export let strayTools = async (
  has: (file: string) => Promise<boolean>,
  vocabFile: string,
): Promise<void> => {
  let found = await Promise.all(
    ['tools.yml', 'tools.json'].map(async (f) => await has(f) ? f : ''),
  )
  let stray = found.find(Boolean)
  if (!stray) return
  throw refuse(
    'arguments',
    `${stray} is not read: a command is a $defs entry in ${vocabFile} ` +
      'marked "tool": true — move each one there, with each argument a ' +
      'JSON Schema and the ones a caller must send listed under required, ' +
      `and delete ${stray}: ${TOOLS_EXAMPLE}`,
  )
}

/** The words an app's command may name: those of the documents its store
 * plants, and those it borrows of another app. */
export let nameable = (
  docs: VocabDoc[],
  uses: Record<string, string>,
): string[] => [...componentsOf(docs), ...Object.keys(uses)]

/** The digest of what a release tells its store. A release that would tell
 * the same again tells it nothing, so what its packages lend is part of it: a
 * package's new property reaches the store on the app's next release. */
export let told = (
  mine: VocabDoc,
  accepted: string[],
  uses: Record<string, string>,
  lent: VocabDoc[],
): Promise<string> => digest(JSON.stringify([mine, accepted, uses, lent]))
