import type { Shared, Uptake } from '@yaks/directory/directory'
import { installedBy, ratedAs } from '@yaks/platform/uptake-words'

/** What yaks.app says of something shared, wherever it is listed, to a
 * person and to an agent alike (T-160642): when we reviewed it and which
 * version, how many other spaces installed it and how they rate it
 * (T-160643), and whether we feature it or the space that shares it. Counted
 * and read, never stored. */
export type Reputation = Uptake & {
  reviewed: { at: string; version?: number } | null
  featured: boolean
}

export let reputation = (
  shared: Pick<Shared, 'gallery' | 'featured'>,
  { installs, rated }: Uptake,
  publisher?: { featured?: boolean },
): Reputation => {
  let g = shared.gallery
  return {
    rated,
    reviewed: g?.decision == 'approved' && g.listedAt && g.reviewedAt
      ? {
        at: g.reviewedAt,
        ...g.version != null ? { version: g.version } : {},
      }
      : null,
    installs,
    featured: !!shared.featured || !!publisher?.featured,
  }
}

/** A reputation as the few short phrases a card, a page and a tool's answer
 * all say, in that order. */
/// reputed({ reviewed: { at: '2026-11-13T10:00:00Z', version: 3 }, installs: 2, rated: { stars: 5, count: 2 }, featured: true })
///   -> ['Featured by yaks.app', 'Reviewed by yaks.app on 2026-11-13, version 3', 'Installed by 2 other spaces', 'Rated 5 of 5 by 2 spaces']
/// reputed({ reviewed: null, installs: 1, rated: null, featured: false }) -> ['Installed by 1 other space']
export let reputed = (r: Reputation): string[] => [
  ...r.featured ? ['Featured by yaks.app'] : [],
  ...r.reviewed
    ? [
      `Reviewed by yaks.app on ${r.reviewed.at.slice(0, 10)}${
        r.reviewed.version != null ? `, version ${r.reviewed.version}` : ''
      }`,
    ]
    : [],
  installedBy(r.installs),
  ...r.rated ? [ratedAs(r.rated)] : [],
]
