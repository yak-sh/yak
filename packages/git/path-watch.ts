// What waits on paths of a repository: an entity wearing
// `path_watch{root, paths}` is given `path_landed{commit, at}` by each landing
// that changed a file under one of them (./tools.ts `land`). It is not a mark,
// which keeps its first stamp: `at` is always the last landing's. That is all
// that happens here; what follows it is the reader's, such as a wake whose
// `while` asks for a recent one.
import { matchesGlob } from 'node:path'
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { line } from '@yaks/query'

export let PATH_WATCH = 'path_watch'
export let PATH_LANDED = 'path_landed'

/// covers(['docs/**', 'packages/*/vocab.json'], ['docs/a/b.md']) -> true
/// covers(['docs/**', 'packages/*/vocab.json'], ['packages/a/mod.ts']) -> false
/** Whether any of `paths` is one the globs name. */
export let covers = (
  globs: readonly string[],
  paths: readonly string[],
): boolean => paths.some((p) => globs.some((g) => matchesGlob(p, g)))

/** What `commit`, landed `at`, writes on each watch of a file it changed in `root`. */
export let landedOn = async (
  graph: Pick<Graph, 'read' | 'vocab'>,
  root: Eid,
  paths: readonly string[],
  commit: string,
  at: string,
): Promise<Bundle[]> => {
  if (!paths.length || !graph.vocab.comp(PATH_WATCH)) return []
  let watches = await graph.read(
    line`.path_watch.root=${root}&.fields=path_watch`,
  )
  return watches
    .filter((w) =>
      covers((w[PATH_WATCH] as { paths?: string[] }).paths ?? [], paths)
    )
    .map((w) => ({
      entity: { eid: w.entity.eid },
      [PATH_LANDED]: { commit, at },
    }))
}
