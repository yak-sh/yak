/**
 * @yaks/blob — content-addressed storage for a text property, applied without
 * any caller having to know.
 *
 * A blog post's body, a product description, a page of notes: values that are
 * long, often repeated, and awkward in a row. Mark the property and they move:
 *
 * ```ts
 * import { assertObjectMatch } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 * import { graph } from '@yaks/graph'
 * import { storage } from '@yaks/sqlite'
 * import { open } from '@yaks/sqlite/db'
 * import {
 *   blobKeywords,
 *   blobRead,
 *   blobs,
 *   blobSchema,
 *   sqliteBlobs,
 * } from '@yaks/blob'
 *
 * let blog = {
 *   $defs: {
 *     post: {
 *       component: true,
 *       type: 'object',
 *       properties: {
 *         title: { type: 'string' },
 *         // the one declaration this package reads
 *         body: { type: 'string', store: 'blob' },
 *       },
 *     },
 *   },
 * }
 * let vocab = loadVocab([blog], [blobKeywords])
 * let driver = open(':memory:')
 * let db = storage(driver, vocab, { derived: blobRead(vocab) })
 * for (let s of [...db.ddl(), ...blobSchema()]) driver.query(s)
 * let store = sqliteBlobs(db.statements)
 * let g = graph({ storage: db, vocab, plugins: [blobs(vocab, store)] })
 *
 * g.apply([{ entity: { eid: 'p1' }, post: { body: 'a long essay…' } }])
 * assertObjectMatch(db.read('.post')[0], { post: { body: 'a long essay…' } })
 * ```
 *
 * Nothing between those two lines mentions blobs. The write went in as text and
 * came back as text; in between, the row kept the SHA-256 of the essay and the
 * essay itself went to the store — once, however many posts quote it.
 *
 * ## What it is made of
 *
 * - **One keyword.** {@link blobKeywords} registers `store` with @yaks/vocab,
 *   so a schema can carry the word and this package supplies its meaning. To
 *   the schema a body property is a plain string property, and it stays one for
 *   validation, routing and queries.
 * - **One plugin.** {@link blobs} replaces the text with its address on the way
 *   in and puts it back before `apply()` returns. It runs inside the
 *   transaction, so the bytes and the row that addresses them commit together.
 * - **One byte-store interface.** {@link Blobs} is `has`, `get` and `put` over
 *   `Uint8Array`, keyed by {@link address}. Three implementations ship with the
 *   package: {@link sqliteBlobs} (a table beside your rows — synchronous, and
 *   the only one SQL can read through), `fileBlobs` (a directory, from `@yaks/file/blobs`), and
 *   {@link objectBlobs} (an S3-shaped bucket, R2 included).
 * - **Two read paths.** Over SQL, {@link blobRead} resolves the address in the
 *   statement itself; over any other store, {@link hydrate} resolves the
 *   bundles a read returned.
 *
 * Removing the plugin does not strand your data: a body property is a text
 * property holding a hash, and the store is a table of hashes and text.
 *
 * The core — the keyword, the plugin, the interface, and the SQLite store —
 * imports no platform API, so the same code runs on a server, in a worker, and
 * in a browser tab. `fileBlobs` is the one store that needs a filesystem, so it
 * lives in @yaks/file (`@yaks/file/blobs`), which those runtimes never load.
 *
 * @module
 */

export * from './keywords.ts'
export * from './props.ts'
export * from './store.ts'
export * from './plugin.ts'
export * from './sqlite.ts'
export * from './hydrate.ts'
export * from './object.ts'
export * from './accepts.ts'
export * from './parts.ts'
export * from './sha256.ts'
export * from './stream.ts'
export { fixed, type Turn, turns } from './fixed.ts'
export * from './image.ts'
export { broken } from './broken.ts'
export * from './serve.ts'
export * from './mime.ts'
export * from './content_type.ts'
export * from './representation.ts'
export * from './representation_rules.ts'

export {
  VALUE_LIMIT,
  type ValueRange,
  valueRange,
  type ValueReader,
  type ValueSearch,
  valueSearch,
  type ValueTool,
  valueTools,
} from './value.ts'
export {
  addressOf,
  type Artifact,
  artifactBytes,
  artifactDoc,
  type ArtifactStore,
  keep,
  useOf,
} from './artifact.ts'
