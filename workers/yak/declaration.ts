// Each release's declaration (@yaks/platform/declaration), lent this Worker's
// Files door and manifest reader. Each loads when first asked: a store that
// needs neither compiles neither.
import { type Declarations, declarations } from '@yaks/platform/declaration'
export type { Declaration } from '@yaks/platform/declaration'

export type DeclarationStorage = Parameters<
  typeof import('./files.ts').keptBytes
>[0]

export let {
  keepDeclaration,
  declarationOf,
  declarationsFor,
  releasedDoc,
  toolsOf,
}: Declarations<DeclarationStorage> = declarations({
  kept: async (...args) => (await import('./files.ts')).keptBytes(...args),
  words: async (source, file) =>
    (await import('./vocab.ts')).appDoc(source, file),
})
