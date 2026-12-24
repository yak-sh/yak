// The graph plugin this package contributes: the module a server imports at
// `@yaks/lens/graph`. Old callers and rows still in an old shape are translated
// at the graph. A stack lends the renames its manifest declares and configures
// which packages' steps its rows may still be owed; one lent neither reads the
// steps its graph keeps (`_lens`).
import type { Bundle, Plugin } from '@yaks/graph'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import { lensesIn, packageEid } from './described.ts'
import { lensDocAt } from './manifest.ts'
import { lenses } from './plugin.ts'

/** What a stack gives this plugin. */
export type Options = {
  /** the stack's name and its manifest as deployed now, whose renames are read
   * at the package `@app/<name>` names */
  store?: { name: string; manifest: () => VocabDoc }
  /** labelled documents whose steps stored rows may not have moved past: such a
   * row is read, and written over, in its current shape */
  pending?: VocabDoc[]
}

/** What this reads of its host. */
type Host = {
  vocab: Vocab
  report?: (
    error: unknown,
    context?: { during?: { request?: string } },
  ) => void | Promise<void>
}

/** The rename vocabulary and translation hooks. A row a lens could not
 * normalize is the host's to report. */
export let plugins = (
  host: Host,
  { store, pending = [] }: Options = {},
): Plugin[] => {
  let report = (error: unknown) =>
    host.report
      ? void host.report(error, { during: { request: 'lens normalize' } })
      : console.error(error)
  if (!store && !pending.length) return [lenses(report)]
  let rows: Bundle[] = [
    ...lensesIn(pending),
    ...store ? lensesIn([lensDocAt(store.name, store.manifest())]) : [],
  ]
  let speaks = Object.fromEntries(
    pending.map((doc) => [packageEid(doc.label!), 0]),
  )
  return [lenses(report, { vocab: host.vocab, rows, speaks })]
}
