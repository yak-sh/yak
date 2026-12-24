// Where something shared stands in the gallery, and the decisions about it:
// the ask, the review, the code review and the featured mark. Every one is a
// directory write through the host's own `Stamp`. The pages, letters and signed
// links around them are the host's.
import { type Actor, type Bundle, token } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { short } from '@yaks/id'
import { CallError } from '@yaks/tools/errors'
import type { Directory, Shared } from '@yaks/directory/directory'
import type { App, Space } from '@yaks/platform/directory-types'
import { type Host, url } from '@yaks/platform/host'

/** Writes the directory as the platform, recorded as `actor`. */
export type Stamp = (
  mutation: { entities: Bundle[] },
  opts?: { actor?: Actor },
) => Promise<Bundle[]>

/** The rows a letter writes, sent once the decision beside them commits. */
export type Letter = (at?: string) => Bundle[]

export type Standing = 'listed' | 'asked' | 'no'

export let standing = (shared: Pick<Shared, 'gallery'>): Standing =>
  shared.gallery?.listedAt ? 'listed' : shared.gallery?.askedAt ? 'asked' : 'no'

/** Whether one of the platform's own people owns this space. */
export let ours = async (
  dir: Pick<Directory, 'platform' | 'owners'>,
  space: Pick<Space, 'eid'>,
): Promise<boolean> => {
  let meta = await dir.platform()
  if (!meta) return false
  let staff = new Set(await dir.owners(meta))
  return (await dir.owners(space)).some((person) => staff.has(person))
}

/** One submission as a decision is bound to it: the entity, the ask's own
 * time, and the published version on review. */
export type Submission = { eid: string; asked: string; version: number }

/** The submission waiting on `shared`, or null when nothing waits. */
export let submission = (
  shared: Pick<Shared, 'eid' | 'gallery' | 'published'>,
): Submission | null =>
  standing(shared) == 'asked'
    ? {
      eid: shared.eid,
      asked: shared.gallery!.askedAt,
      version: shared.published?.version ?? 0,
    }
    : null

/** `shared` as the ask written at `at` will leave it: what a letter sent
 * with that ask signs its tickets for, since it is written before the ask. */
export let pending = <T extends Shared>(shared: T, at: Date): T => ({
  ...shared,
  gallery: { askedAt: at.toISOString(), listedAt: '' },
})

/** Why a decision bound to `expect` cannot be made on `shared` as it reads
 * now, or null when it can: the same entity, still waiting on that very
 * submission, at that version. */
export let unlike = (
  shared: Pick<Shared, 'eid' | 'gallery' | 'published'>,
  expect: Submission,
): string | null => {
  let now = submission(shared)
  if (shared.eid != expect.eid && short(shared.eid) != expect.eid) {
    return 'it is not the one submitted'
  }
  if (!now) return 'that submission is no longer waiting for review'
  if (now.asked != expect.asked) {
    return 'that submission was replaced by a newer one'
  }
  if (now.version != expect.version) {
    return `it changed to version ${now.version} since version ` +
      `${expect.version} was shown`
  }
  return null
}

// The one sentence every door says about where an app stands, so the tool
// answer, the space page and the review door never tell three stories.
export let saying = (at: Standing, env: Host = {}): string =>
  at == 'listed'
    ? `listed in the gallery — ${url(env, '/gallery')}`
    : at == 'asked'
    ? 'awaiting gallery review'
    : 'not in the gallery'

export type Verdict = { verdict: 'approve' | 'reject'; findings: string }

// ---- the stamps --------------------------------------------------------
//
// Both words are server-owned (vocab.ts), so both go through the kernel's own
// door (directory.ts `stamp`) rather than a person's write — a listing is the
// platform's word about what is shared, never its own about itself.

let asking = (shared: Shared, at: string): Bundle => ({
  entity: { eid: shared.eid },
  gallery: {
    asked_at: at,
    asked_version: shared.published?.version || null,
    listed_at: null,
    reviewed_at: null,
    decision: null,
    by: null,
    via: null,
    reason: null,
  },
  code_review: null,
})

export let ask = (
  stamp: Stamp,
  shared: Shared,
  now: Date = new Date(),
): Promise<Bundle[]> => stamp({ entities: [asking(shared, now.toISOString())] })

/** One directory transaction records the ask and queues its letter. The
 * first caller to mark the app owns the letter, even across Worker retries. */
export let submit = (
  stamp: Stamp,
  app: App,
  letter: Letter,
  now: Date = new Date(),
): Promise<Bundle[]> => {
  let at = now.toISOString()
  return stamp({
    entities: [{
      ...asking(app, at),
      $was: {
        gallery: {
          listed_at: null,
          asked_at: token(app.gallery?.askedAt || null),
        },
        published: { version: token(app.published?.version ?? null) },
      },
    }, ...letter(at)],
  })
}

/** The decision every door writes: the review link, gallery_review, and an
 * ask that skips review. A decline clears the pending ask while retaining who
 * decided and why. It holds only while the row is as it was read: the same
 * ask, listing and version (`$was`), so of two decisions made on one read,
 * one is written and the other is refused as stale. */
export let decision = (
  shared: Shared,
  approve: boolean,
  actor: Actor,
  reason = '',
  now: Date = new Date(),
): Bundle => ({
  entity: { eid: shared.eid },
  gallery: {
    asked_at: approve ? shared.gallery?.askedAt || now.toISOString() : null,
    listed_at: approve ? now.toISOString() : null,
    reviewed_at: now.toISOString(),
    decision: approve ? 'approved' : 'declined',
    by: actor.by ?? null,
    via: actor.via ?? null,
    reason,
  },
  $was: {
    gallery: {
      asked_at: token(shared.gallery?.askedAt || null),
      listed_at: token(shared.gallery?.listedAt || null),
    },
    // Version 0 is how a row with no version reads back: nothing to hold.
    ...shared.published?.version
      ? { published: { version: token(shared.published.version) } }
      : {},
  },
})

export let decide = (
  stamp: Stamp,
  shared: Shared,
  approve: boolean,
  actor: Actor,
  reason = '',
): Promise<Bundle[]> =>
  stamp({ entities: [decision(shared, approve, actor, reason)] }, {
    actor,
  })

/** What gallery_review's `submission` argument binds a decision to, checked
 * against `shared` as it reads now: refused as a conflict when that
 * submission is no longer the one waiting (`unlike`). Unsaid, nothing is
 * bound and the explicit admin decision stands on the row as read. */
export let expecting = (shared: Shared, raw: unknown): void => {
  if (raw == null) return
  let s = raw as Partial<Submission>
  if (
    typeof raw != 'object' || typeof s.eid != 'string' ||
    typeof s.asked != 'string' || typeof s.version != 'number'
  ) {
    throw new CallError(
      'arguments',
      'submission is { eid, asked, version }, as the review link binds it',
    )
  }
  let why = unlike(shared, s as Submission)
  if (why) throw new CallError('conflict', `${why}. Nothing was changed.`)
}

/** `decide`, with a row that moved under it refused as a conflict: the
 * decision another door made first stands, and this one writes nothing. */
export let judge = async (
  stamp: Stamp,
  shared: Shared,
  approve: boolean,
  actor: Actor,
  reason = '',
): Promise<void> => {
  try {
    await decide(stamp, shared, approve, actor, reason)
  } catch (e) {
    if (!(e instanceof Stale)) throw e
    throw new CallError(
      'conflict',
      'it was decided or changed while this decision was being made. ' +
        'Nothing was changed; read it again.',
    )
  }
}

/** The word off the row entirely: un-asked and un-listed at once, which is
 * what withdrawing means (`gallery: false`, app_unpublish). */
export let drop = (stamp: Stamp, shared: Shared): Promise<Bundle[]> =>
  stamp({
    entities: [{
      entity: { eid: shared.eid },
      gallery: null,
      code_review: null,
    }],
  })

/** An agent's code review of the release asked about: on the shared row,
 * where a new ask or a withdrawal clears it with the ask, and on the release
 * itself (its `deploy` row), where it stays. A release that passed is one
 * another space's copy may run unsandboxed (./copy-rules.ts
 * `vetted`, T-1857). */
export let reviewed = (
  shared: Shared,
  code: Verdict,
  actor: Actor,
  release: string | null,
  now: Date = new Date(),
): Bundle[] => {
  let review = {
    verdict: code.verdict,
    findings: code.findings,
    at: now.toISOString(),
    by: actor.by ?? null,
    via: actor.via ?? null,
  }
  return [
    {
      entity: { eid: shared.eid },
      code_review: { ...review, version: shared.published?.version ?? 0 },
    },
    ...release ? [{ entity: { eid: release }, code_review: review }] : [],
  ]
}

/** Store the verdict and queue the owner's letter together, only while this
 * submission still waits. A retry sees the existing verdict instead of mailing twice. */
export let review = async (
  stamp: Stamp,
  shared: Shared,
  code: Verdict,
  actor: Actor,
  release: string | null,
  letter?: Letter,
) => {
  if (!letter) {
    await stamp({ entities: reviewed(shared, code, actor, release) }, {
      actor,
    })
    return
  }
  let [onOffer, ...onRelease] = reviewed(shared, code, actor, release)
  try {
    await stamp({
      entities: [
        {
          ...onOffer,
          $was: {
            gallery: {
              asked_at: token(shared.gallery?.askedAt || null),
              listed_at: null,
            },
            published: { version: token(shared.published?.version ?? null) },
            code_review: { version: token(shared.gallery?.version ?? null) },
          },
        },
        ...onRelease,
        ...letter(),
      ],
    }, { actor })
  } catch (e) {
    if (!(e instanceof Stale)) throw e
    throw new CallError(
      'conflict',
      'The gallery submission changed or was already reviewed. Nothing was changed.',
    )
  }
}

/** The platform's featured mark on something shared or on a space, or the
 * mark taken off (`gallery_feature`, T-160642). */
export let featuring = (
  eid: string,
  on: boolean,
  actor: Actor,
  now: Date = new Date(),
): Bundle => ({
  entity: { eid },
  featured: on
    ? {
      at: now.toISOString(),
      by: actor.by ?? null,
      via: actor.via ?? null,
    }
    : null,
})

export let feature = (
  stamp: Stamp,
  eid: string,
  on: boolean,
  actor: Actor,
): Promise<Bundle[]> =>
  stamp({ entities: [featuring(eid, on, actor)] }, { actor })
