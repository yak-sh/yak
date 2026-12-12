import { narrow, pick, type VocabDoc } from '@yaks/vocab/runtime'
import doc from './vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

/** Import marks are needed only by graphs that take over an existing file. */
export let importDoc: VocabDoc = pick(
  doc,
  ['import_progress', 'imported'],
  'sqlite-import',
)

/** The tool declarations this plugin contributes. */
export let sqliteDoc: VocabDoc = narrow(
  doc,
  (name) => !Object.hasOwn(importDoc.$defs!, name),
)

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every document this plugin declares. */
export let docs: VocabDoc[] = [sqliteDoc]
