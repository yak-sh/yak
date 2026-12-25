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
 * The composed documents with a host's own choice of what it keeps no history
 * of: each component `options.without` names, and, where `options.components`
 * names the only ones it keeps, every other, declared `journal: false`; and
 * each `options.withoutOn` names declared to keep none on an entity carrying
 * one of the components it lists. The choice is made in the vocabulary so the
 * journal, the store's versions and every page read the one answer. A name no
 * document declares changes nothing. A component a host keeps no history of is
 * still not bookkeeping, so its cleared values keep their recoverable copy
 * (`trash: true`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 *
 * let note = { component: true, properties: {} }
 * let docs = [{ $defs: { note, page: note } }]
 * let kept = (options: Record<string, unknown>) => {
 *   let [{ $defs }] = revise(docs, options)
 *   return [$defs!.note.journal, $defs!.page.journal]
 * }
 * equal(kept({ without: ['note'] }), [false, undefined])
 * equal(kept({ components: ['note'] }), [undefined, false])
 * equal(revise(docs, { components: ['note'] })[0].$defs!.page.trash, true)
 * equal(kept({ withoutOn: { page: ['note'] } }), [
 *   undefined,
 *   { except: ['note'] },
 * ])
 * ```
 */
export let revise = (
  docs: VocabDoc[],
  options: Record<string, unknown> = {},
): VocabDoc[] => {
  let named = (list: unknown) =>
    Array.isArray(list) ? new Set(list.map(String)) : undefined
  let without = named(options.without), only = named(options.components)
  let on = (options.withoutOn ?? {}) as Record<string, string[]>
  if (!without?.size && !only && !Object.keys(on).length) return docs
  let choice = (name: string) =>
    without?.has(name) || only && !only.has(name)
      ? { journal: false, trash: true }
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
