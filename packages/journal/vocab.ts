// `@yaks/journal/vocab` — the declarations, and only the declarations: the
// `history` tool implemented in ./tools.ts, and the two components the journal
// is read as, `_tx` and `_change`. Both are computed: the journal is the record
// of what was applied, never part of it, so no table holds them and nothing
// writes them, and `backed` names the journal's own rows as what they are read
// from (./backed.ts).

import type { VocabDoc } from '@yaks/vocab'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

export { backed } from './backed.ts'

/** The declarations this plugin contributes. */
export let journalDoc: VocabDoc = doc

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [journalDoc]

/**
 * The composed documents with each component `options.without` names declared
 * `journal: false`: a host's own choice of what it keeps no history of, made
 * in the vocabulary so the journal, the store's versions and every page read
 * the one answer. A name no document declares changes nothing.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 *
 * let note = { component: true, properties: {} }
 * let [doc] = revise([{ $defs: { note, page: note } }], { without: ['note'] })
 * equal([doc.$defs!.note.journal, doc.$defs!.page.journal], [false, undefined])
 * ```
 */
export let revise = (
  docs: VocabDoc[],
  options: Record<string, unknown> = {},
): VocabDoc[] => {
  if (!Array.isArray(options.without)) return docs
  let without = new Set(options.without.map(String))
  return docs.map((d) => ({
    ...d,
    $defs: Object.fromEntries(
      Object.entries(d.$defs ?? {}).map(([name, s]) => [
        name,
        without.has(name) && s.component === true && s.extends !== true
          ? { ...s, journal: false }
          : s,
      ]),
    ),
  }))
}
