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
 * `journal: false`, and each `options.withoutOn` names declared to keep no
 * history on an entity carrying one of the components it lists: a host's own choice of what it keeps no history of, made
 * in the vocabulary so the journal, the store's versions and every page read
 * the one answer. A name no document declares changes nothing.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 *
 * let note = { component: true, properties: {} }
 * let [doc] = revise([{ $defs: { note, page: note } }], { without: ['note'] })
 * equal([doc.$defs!.note.journal, doc.$defs!.page.journal], [false, undefined])
 * let [on] = revise([{ $defs: { note, page: note } }], {
 *   withoutOn: { page: ['note'] },
 * })
 * equal(on.$defs!.page.journal, { except: ['note'] })
 * ```
 */
export let revise = (
  docs: VocabDoc[],
  options: Record<string, unknown> = {},
): VocabDoc[] => {
  let without = Array.isArray(options.without)
    ? options.without.map(String)
    : []
  let on = (options.withoutOn ?? {}) as Record<string, string[]>
  if (!without.length && !Object.keys(on).length) return docs
  let choice = (name: string) =>
    without.includes(name)
      ? { journal: false }
      : Object.hasOwn(on, name)
      ? { journal: { except: on[name] } }
      : undefined
  return docs.map((d) => ({
    ...d,
    $defs: Object.fromEntries(
      Object.entries(d.$defs ?? {}).map(([name, s]) => [
        name,
        s.component === true && s.extends !== true && s.journal !== false
          ? { ...s, ...choice(name) }
          : s,
      ]),
    ),
  }))
}
