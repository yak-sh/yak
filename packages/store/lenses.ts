// What a hosted page speaks: the lens steps its app's own `vocab.json` declares
// (@yaks/lens `lensDocAt`) and the session step it shipped with, and the header
// the kernel tells a store them in.
import { lensDocAt, versions } from '@yaks/lens'
import type { ReadOpts } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import { sessionPackage, sessionStep } from '@yaks/session/lens'

/** The directory keeps the newest store vocabulary while code rolls back. */
export let latestSpeaks = (
  name: string,
  doc: VocabDoc,
  was?: Record<string, number>,
): Record<string, number> | undefined => {
  let next = {
    ...versions([lensDocAt(name, doc)]),
    [sessionPackage]: sessionStep,
  }
  return Object.fromEntries(
    [...new Set([...Object.keys(was ?? {}), ...Object.keys(next)])].map((
      pkg,
    ) => [pkg, Math.max(was?.[pkg] ?? 0, next[pkg] ?? 0)]),
  )
}

/** The versions a request says its caller speaks. */
export let spoken = (request: Request): ReadOpts => {
  let said = request.headers.get('x-yak-speaks')
  return said ? { speaks: JSON.parse(said) } : {}
}

/** What a release's pages speak: the lens steps its own vocabulary declares,
 * and the session step it shipped with. A deploy records it (`deploy.speaks`). */
export let ownSpeaks = (
  name: string,
  doc: VocabDoc,
  session = sessionStep,
): Record<string, number> => ({
  ...versions([lensDocAt(name, doc)]),
  [sessionPackage]: session,
})
