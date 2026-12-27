// The schema one store's file stands at: the shape of its words, that shape
// widened by what its branches say, and whether the file already has it.
import type { Driver } from '@yaks/sql'
import type { VocabDoc } from '@yaks/vocab'
import { widened } from './manifest-words.ts'
import {
  fitOf,
  fitSchema,
  type Shape,
  type ShapeOf,
  stands,
  unmoved,
} from './store-schema.ts'
import type { StoreKind } from './store-words.ts'

/** What a store object lends the fitting of its schema. */
export type StoreFittingHost = {
  kind: () => StoreKind
  shapeOf: ShapeOf
  /** whether the store's data requires versions */
  versioned: () => boolean
  /** the Worker version the object runs under, where it has one */
  version: () => string | null
  driver: () => Driver
  read: (key: string) => string | null
  write: (key: string, value: string) => void
  /** remembers a word now, to be written once the answer has left */
  hold: (key: 'unmoved', value: string) => void
  /** each declaration the store's branches hold */
  branches: () => string[]
  /** a declaration's text as a vocabulary document */
  words: (declared: string) => VocabDoc
  /** runs work the object takes whatever it costs
   * (@yaks/durable-object `take`) */
  take: <T>(body: () => T) => T
}

/** One store's schema: the shape it wants, and whether its file has it. */
export type StoreFitting = {
  /** The shape of `declared` (the store's own `vocab.json` where unsaid), kept
   * with versions where the store's data requires them. */
  shape: (declared?: string | null) => Shape
  /** The schema the file holds: main's words, and every word a branch adds to
   * them, so a draft's new component or property has its table and column
   * beside main's, which main neither speaks nor writes. */
  fitted: (shape: Shape) => Shape
  /** Brings the file to a shape, answering what it left undone. */
  fit: (
    shape: Shape,
    report?: (error: Error, tags: Record<string, string>) => unknown,
  ) => Error[]
  /** Whether a full start already fitted this shape under this version. */
  stood: (shape: Shape) => boolean
  /** Whether the tables stand as this version's schema has them, though no
   * full start has fitted them under it. */
  unmoved: (shape: Shape) => boolean
}

/**
 * A store follows its vocabulary through its print, as the box does
 * (@yaks/sqlite `follow`, D-121389): a wake whose print the store recorded runs
 * no DDL, and one whose print is new adds what is missing and records it. An
 * unnamed object raises nothing yet; its first named request picks its kind.
 *
 * The release before prints kept only the stamp, and a rollback can still run
 * it; it installs over whatever a print stands for. So until it can no longer
 * run, the stamp decides when the pass runs: where it is not this one, the
 * print is forgotten and the pass runs again, and where it is, a print the
 * store lacks is recorded with no pass. Each pass writes the stamp.
 *
 * What the pass leaves undone (a table whose rows do not fit, a unique index
 * they break) is answered for the caller: a wake reports it and serves the
 * shape the store holds, and a draft's deploy is refused with it. The print
 * stays unrecorded, so the next wake tries again.
 *
 * A pass that leaves nothing undone is remembered as fitted: this Worker
 * version, these words, and the stamp it left. A wake that finds all three as
 * they were renders no schema at all, and one that finds any moved (a deploy, a
 * new vocabulary, a rollback's pass) asks the print again.
 *
 * The pass is the store's to take whatever it costs, as a deploy's install is:
 * it runs on whichever request first wakes the store under a new print, and an
 * index it builds over a populated table writes a row per row, once.
 */
export let storeFitting = (host: StoreFittingHost): StoreFitting => {
  let shape = (declared = host.read('vocab')) =>
    host.shapeOf(host.kind(), declared, host.versioned())
  let fit = (shape: Shape) =>
    fitOf(host.version(), shape.key, host.read('schema'))
  // Kept while main's words and the branches' stay the same: the listing
  // reader checks the fit on every read, and working it out again parses each
  // branch's declaration, widens them and renders the print. printbound's store
  // spent 150-300 ms of CPU on each one-row read, and a page's dozen reads at
  // once queued past the gateway's deadline (bug 9e9b3e3e, 2026-12-21).
  let held: { said: string; shape: Shape } | undefined
  return {
    shape,
    fitted: (main) => {
      if (host.kind() != 'app') return main
      let branches = host.branches()
      if (!branches.length) return main
      let words = host.read('vocab') ?? '{}'
      let said = [main.key, words, ...branches].join('\n')
      if (held?.said === said) return held.shape
      let fitted = shape(JSON.stringify(widened(
        host.words(words),
        branches.map((text) => host.words(text)),
        (name) => main.vocab.def(name),
      )))
      held = { said, shape: fitted }
      return fitted
    },
    fit: (shape, report) =>
      host.take(() =>
        fitSchema(
          host.driver(),
          shape,
          host.read,
          host.write,
          host.version,
          report,
        )
      ),
    stood: (shape) => stands(host.read('fitted'), fit(shape)),
    // Asking renders the whole schema, about 170 ms of CPU for printbound's in
    // a new isolate, so a yes is kept for the wakes after it.
    unmoved: (shape) => {
      let now = fit(shape)
      if (stands(host.read('unmoved'), now)) return true
      if (!unmoved(host.driver(), shape, host.read)) return false
      host.hold('unmoved', now)
      return true
    },
  }
}
