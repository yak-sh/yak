// A minified frame names a bundle's module and a place in it; the maps that
// module shipped with name the source it was built from. A host lends a
// reader of the maps a Worker version shipped with (@yaks/cloudflare
// `keptMaps`); this module only maps.

import {
  originalPositionFor,
  type SourceMapInput,
  TraceMap,
} from '@jridgewell/trace-mapping'
import type { Bundle } from '@yaks/graph'
import { comp, type Frame, str } from './model.ts'

/** The maps a Worker version shipped with, by module file name, or why there
 * are none. */
export type Bundles = (
  script: string,
  version: string,
) => Promise<
  { maps: Record<string, object>; sha: string } | { missing: string }
>

// A map is decoded once for every frame and occurrence that asks it.
let traced = new WeakMap<object, TraceMap>()
let tracing = (map: object) => {
  let got = traced.get(map)
  if (!got) traced.set(map, got = new TraceMap(map as SourceMapInput))
  return got
}

/// unbundled([{ file: 'x.js', line: 1, column: 1 }], {}) -> [{ file: 'x.js', line: 1, column: 1 }]
/** Each frame with `source`, `path:line:column` of what it was built from,
 * where its module's map covers it. Stack columns count from 1, as source
 * columns are said here. */
export let unbundled = (
  frames: Frame[],
  maps: Record<string, object>,
): Frame[] =>
  frames.map((frame) => {
    let map = maps[frame.file.split('/').at(-1)!]
    if (!map || !frame.line || !frame.column) return frame
    let at = originalPositionFor(tracing(map), {
      line: frame.line,
      column: frame.column - 1,
    })
    return at.source
      ? { ...frame, source: `${at.source}:${at.line}:${at.column + 1}` }
      : frame
  })

/** An occurrence whose frames name the sources of the Worker version that
 * threw it (its error's `script` and `version` tags), and the commit they
 * are at. A version with no maps says why in the exception's `maps`. */
export let unbundledRow = async (
  row: Bundle,
  bundles: Bundles,
): Promise<Bundle> => {
  let x = comp(row, 'exception')
  let tags = (comp(row, 'error').tags ?? {}) as Record<string, unknown>
  let script = str(tags.script), version = str(tags.version)
  if (!Array.isArray(x.frames) || !script || !version) return row
  let kept = await bundles(script, version).catch((error: Error) => ({
    missing: `unread: ${error.message}`,
  }))
  return {
    ...row,
    exception: 'maps' in kept
      ? {
        ...x,
        frames: unbundled(x.frames as Frame[], kept.maps),
        sources: kept.sha,
      }
      : { ...x, maps: kept.missing },
  }
}
