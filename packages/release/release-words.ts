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

/** The apps whose words a release reads, in the order given: those not in the
 * trash, and the one releasing. A trashed app keeps its store, and homes no
 * component name for the apps still serving. */
export let homing = <A extends { eid: string; trashed?: unknown }>(
  apps: A[],
  app?: A,
): A[] => {
  let all = apps.filter((a) => !a.trashed)
  return app && !all.some((a) => a.eid == app.eid) ? [...all, app] : all
}

/** The declaration the live release serves, where this release would tell the
 * store the same words and make the same commands of them, or null. */
export let carrying = <
  S extends { told?: string; vocab: VocabDoc; tools: unknown },
>(
  standing: S | null | undefined,
  telling: string,
  commands: (vocab: VocabDoc) => unknown,
): S | null =>
  standing?.told == telling &&
    JSON.stringify(commands(standing.vocab)) == JSON.stringify(standing.tools)
    ? standing
    : null

/** What a release moved in an app's words, a line each: the properties added,
 * those the manifest stopped naming that still hold rows, and those dropped. */
export let movedSaid = (
  vocabFile: string,
  moved: { added: string[]; retained: string[]; dropped: string[] },
): string =>
  (moved.added.length ? `\nadded: ${moved.added.join(', ')}` : '') +
  // What to do about a property the manifest stopped naming: a bare list
  // left a half-done rename unnoticed (C-32730 item 4). The file named is the
  // one the app wrote, since either format of it is a manifest (M-34605).
  (moved.retained.length
    ? `\nkept, not in ${vocabFile} (the rows are there): ${
      moved.retained.join(', ')
    } — name it in ${vocabFile} again to keep writing it, or move its ` +
      'rows to the new word yourself, a row at a time with graph_query ' +
      'then graph_apply. Nothing is migrated behind you; once no row ' +
      'holds a value under it, the next deploy drops it.'
    : '') +
  (moved.dropped.length
    ? `\ndropped (nothing stored in it): ${moved.dropped.join(', ')}`
    : '')
