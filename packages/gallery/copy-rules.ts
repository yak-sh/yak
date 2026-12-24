// What a copy takes of a publication, how it is pinned, whether it may leave
// the sandbox, and which release an update moves it to.
import { sandboxing } from '@yaks/platform/installs'
import type { Reload } from '@yaks/platform/release'
import {
  BUILT,
  type Files,
  own,
  owned,
  type Version,
} from '@yaks/platform/versions'
import type { Change } from '@yaks/platform/written'

// ── What an install takes ────────────────────────────────────────────────

/** Whether a published version's path travels with an install: a file
 * somebody wrote, or the build made from them. */
export let transferable = (path: string): boolean =>
  owned(path) || path.startsWith(BUILT)

/** What of a published version's files an install takes. */
export let taken = (files: Files): Files =>
  Object.fromEntries(
    Object.entries(files).filter(([path]) => transferable(path)),
  )

/** The changes that make a copy's draft, holding `had`, the publication
 * `from`: each of its files at its sha, and each the copy took before that it
 * no longer has gone. `wrote` and `gone` are the files somebody wrote. */
export let copying = (
  from: Files,
  had: Files,
): { changes: Change[]; wrote: string[]; gone: string[] } => {
  let gone = Object.keys(had).filter((path) =>
    transferable(path) && !(path in from)
  )
  return {
    changes: [
      ...Object.entries(from).map(([path, sha]) => ({ path, sha })),
      ...gone.map((path) => ({ path })),
    ],
    wrote: own(Object.keys(from)),
    gone: own(gone),
  }
}

/** What an install writes on its copy's row beside the row a new app is born
 * with: the pin naming the app it came from and the version it took, in the
 * sandbox or out of it (`walled`), and, where it takes over a stranger's
 * store (`visit`), that the store was seeded already, at the version its
 * sample was made at. */
export let pinned = (
  of: string,
  version: number,
  walled: boolean,
  visit: { seeded: number | null } | null = null,
  now: Date = new Date(),
): {
  installed: {
    of: string
    version: number
    sandboxed: string | null
    trusted: string | null
  }
  seeded?: { at: string; version: number }
} => ({
  installed: { of, version, ...sandboxing(walled, now.toISOString()) },
  ...visit
    ? { seeded: { at: now.toISOString(), version: visit.seeded ?? version } }
    : {},
})

/**
 * Whether a copy of a release may run out of the sandbox in a space
 * (T-1857). Jeff, 2026-11-20: "Gallery apps are assumed safe since we do a
 * code review", "Any reviewed app could be unsandboxed, however it's
 * installed", "Or if the app author is in the space it's being installed
 * into". So: the release passed code review, or the space knows who made it,
 * because it is `kin` (the space the release was made in, or one of the
 * platform's own) or `author` (the person who made it, an agent's for whom it
 * writes) is among its `members`. Membership is read at each install and
 * update, so an author who leaves holds back only the next update.
 *
 * ```ts
 * import { vetted } from '@yaks/gallery/copy-rules'
 * import { assertEquals } from '@std/assert'
 * let at = { kin: false, members: new Set(['ann']) }
 * assertEquals(vetted({ reviewed: false, author: 'bob' }, at), false)
 * assertEquals(vetted({ reviewed: true, author: 'bob' }, at), true)
 * assertEquals(vetted({ reviewed: false, author: 'ann' }, at), true)
 * ```
 */
export let vetted = (
  release: { reviewed?: boolean; author?: string | null },
  at: { kin: boolean; members: ReadonlySet<string> },
): boolean =>
  !!release.reviewed || at.kin ||
  (!!release.author && at.members.has(release.author))

/** The version an update moves a copy at `was` to, where its publisher
 * offers `to`: `to` itself in the sandbox (`walled`), else the newest of
 * their releases after `was` and up to `to` that `ok` vets (`to` alone where
 * the offer went back), or null where none does and the copy waits. */
export let next = <V extends Pick<Version, 'version'>>(
  theirs: V[],
  was: number,
  to: number,
  walled: boolean,
  ok: (release: V) => boolean,
): number | null =>
  walled ? to : theirs
    .filter((v) =>
      (to <= was ? v.version == to : v.version > was && v.version <= to) &&
      ok(v)
    )
    .reduce<number | null>((n, v) => Math.max(n ?? 0, v.version), null)

/** Whether moving a copy from version `was` to `to` of its publisher's
 * releases (`theirs`) needs its open pages reloaded: going back, or crossing a
 * release that said so. */
export let reloads = (
  theirs: Pick<Version, 'version' | 'reload'>[],
  was: number,
  to: number,
): Reload | undefined =>
  to < was ||
    theirs.some((v) =>
      v.version > was && v.version <= to && v.reload == 'required'
    )
    ? 'required'
    : undefined
