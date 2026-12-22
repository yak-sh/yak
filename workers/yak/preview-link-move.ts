// A preview link kept the moment it stopped opening, `preview_link.until`,
// half a day to a day after it was made. A link now opens until it is revoked
// or its draft is discarded (preview.ts `issued`, T-9157), so this sheds the
// property, and every link already sent opens again. Two kinds are deleted
// instead: a link whose draft is neither open nor known released, which has
// nothing of its own to show, and one that had already lapsed on a private app
// whose draft was since released, which would show that app's live rows to
// people whose access had ended. Only the directory holds links.
import { line } from '@yaks/query'
import type { Line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import type { VocabDoc } from '@yaks/vocab'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Rule } from './mover.ts'

/** The retired property, as the directory last declared it. */
export let previewUntilSource: VocabDoc = {
  $defs: {
    preview_link: {
      component: true,
      extends: true,
      properties: { until: { type: 'string', format: 'date-time' } },
    },
  },
}

// A link that stopped opening before this had lapsed when links stopped
// expiring.
let LAPSED = '2026-12-23T00:00:00.000Z'

let shown = (link: Comp, until: string, read: (line: Line) => Bundle[]) => {
  let lapsed = until < LAPSED
  let open = link.version == null &&
    read(line`.entity.eid=${String(link.draft)}&.app_draft`).length > 0
  if (open) return true
  let released = link.version != null ||
    read(line`.deploy.draft=${String(link.draft)}&.limit=1`).length > 0
  // A TV's link names a draft or its app, and is read only while it is paired.
  if (!released) return !!link.screen
  if (!lapsed) return true
  let [app] = read(line`.entity.eid=${String(link.app)}&.app`)
  return ['public', 'open'].includes(
    String((app?.app as Comp | undefined)?.access),
  )
}

/** A link's patch: its end gone, guarded on it as it was read, or the link. */
export let previewUntilMove = (
  row: Bundle,
  read: (line: Line) => Bundle[] = () => [],
): Bundle[] => {
  let link = row.preview_link as Comp | undefined
  if (typeof link?.until != 'string') return []
  return [
    shown(link, link.until, read)
      ? {
        entity: { eid: row.entity.eid },
        preview_link: { until: null },
        $was: { preview_link: { until: token(link.until) } },
      }
      : { entity: { eid: row.entity.eid }, $delete: true },
  ]
}

export let previewUntilRule: Rule = {
  mark: 'yak/store/preview-until/1',
  stores: [PLATFORM_STORE],
  live: 'all',
  find: line`.preview_link.until&*`,
  source: previewUntilSource,
  move: previewUntilMove,
  drop: ['preview_link.until'],
}
