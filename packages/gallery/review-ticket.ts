// The signed links a review letter carries: which submission of which app or
// skill, at which version, and which answer.
import type { Shared } from '@yaks/directory/directory'
import { derivedEid } from '@yaks/graph/identity'
import { INTERNAL } from '@yaks/mail/platform-letter'
import { type Host, url as siteUrl } from '@yaks/platform/host'
import { opened, seal } from '@yaks/platform/seal'
import { GALLERY } from '@yaks/site/listed-pages'
import { standing, type Submission, submission } from './gallery-review.ts'

// Where the gallery lives, and where a letter's links land. What the page says
// about itself — its title and its line — is @yaks/site/listed-pages', beside the same two
// facts about every other page of this site; a page the worker draws is still
// one of the site's pages, and the list it belongs to is kept in one place.
export let PATH: string = GALLERY.path
export let REVIEW: string = `${PATH}/review`

// Where a code review is asked for: the yaks.app project's own address on the
// box (its project wears it), so the letter is filed as a priority-1 task on
// that project's board (@yaks/mail `mail_task`), which an agent picks up. It
// never reaches the platform's owner; his letter follows the review.
export let CODE_REVIEW: string = INTERNAL

/** The line a review letter names its matter with: one submission at one stage,
 * an agent's reading (`code`) or the owner's decision (`owner`). A later letter
 * about the same matter joins the task the first one filed (@yaks/mail
 * `subjects`), and the owner's never joins the agent's. */
export let matter = (
  at: Pick<Submission, 'eid' | 'asked'>,
  stage: 'code' | 'owner',
): string => `About: ${derivedEid(`gallery ${stage}|${at.eid}|${at.asked}`)}`

// What the letter's links carry: which submission of which app, the revision
// it was asked about, and which answer. The answer rides in the ticket rather
// than the query string for the reason `forever` does in erase.ts — the kernel
// signs it, so nobody can talk a decline into an approval by editing an
// address. A ticket never lapses: it answers its own submission until that is
// settled (`settled`) or superseded by a later one (`bound`). The submission
// is the ask's own time (`gallery.asked_at`), which every new ask writes
// afresh, and the revision is the published version.
//
// Older letters carry less. Before T-5723 a ticket carried the second it died,
// a week after it was signed (`LIFE`), which still says which submission it
// was signed for. Between T-5723 and T-6348 it carried only the app and the
// answer, which binds to no submission: such a link opens a fresh confirmation
// of the current one and never decides on its own.
export type Ticket = {
  app: string
  list: boolean
  /** the submission it was signed for, `gallery.asked_at` */
  asked?: string
  /** the published version that submission asked about */
  version?: number
}

export let ticket = (
  shared: Shared,
  list: boolean,
  secret: string,
): Promise<string> => {
  let at = submission(shared)
  return seal(
    'review',
    {
      app: shared.eid,
      list,
      ...at ? { asked: at.asked, version: at.version } : {},
    } satisfies Ticket,
    secret,
  )
}

// How long a ticket lived before T-5723, which is how a ticket of then says
// when it was signed.
let LIFE = 7 * 24 * 60 * 60_000

/** A review ticket, with when it was signed when only that says which
 * submission it was for (`signed`, a ticket from before T-5723). */
export type Held = Ticket & { signed?: number }

export let ticketed = async (
  token: string,
  secret: string,
): Promise<Held | null> => {
  let t = await opened<Held & { exp?: unknown }>('review', token, secret)
  if (!t || typeof t.app != 'string') return null
  return {
    app: t.app,
    list: !!t.list,
    ...typeof t.asked == 'string' ? { asked: t.asked } : {},
    ...typeof t.version == 'number' ? { version: t.version } : {},
    ...typeof t.exp == 'number' ? { signed: t.exp - LIFE } : {},
  }
}

/** How a held ticket stands to what waits now: `current` decides it,
 * `changed` is the same submission at another version, `superseded` was for
 * an earlier one, and `unbound` cannot say which it was for. Changed and
 * unbound links confirm the current submission afresh; a superseded one
 * changes nothing. */
export type Binding = 'current' | 'changed' | 'superseded' | 'unbound'

// A ticket from before T-5723 was signed just before the ask it went with
// was written, in the same request.
let SKEW = 10_000

/// bound({ app: 'a', list: true, asked: 't1', version: 2 }, { eid: 'a', asked: 't1', version: 2 }) -> 'current'
/// bound({ app: 'a', list: true, asked: 't1', version: 2 }, { eid: 'a', asked: 't1', version: 3 }) -> 'changed'
/// bound({ app: 'a', list: true, asked: 't0', version: 2 }, { eid: 'a', asked: 't1', version: 2 }) -> 'superseded'
/// bound({ app: 'a', list: true }, { eid: 'a', asked: 't1', version: 2 }) -> 'unbound'
export let bound = (
  held: Held,
  now: Submission,
  publishedAt = '',
): Binding => {
  if (held.app != now.eid) return 'superseded'
  if (held.asked != null) {
    if (held.asked != now.asked) return 'superseded'
    return held.version === now.version ? 'current' : 'changed'
  }
  if (held.signed == null) return 'unbound'
  if (Date.parse(now.asked) > held.signed + SKEW) return 'superseded'
  return Date.parse(publishedAt) > held.signed + SKEW ? 'changed' : 'current'
}

/** What became of an ask no longer waiting, as a review link answers a press
 * on it: listed, declined, or withdrawn by its owner. Null while it waits. */
export let settled = (
  shared: Pick<Shared, 'gallery'>,
  title: string,
): { title: string; lead: string } | null => {
  let g = shared.gallery
  let on = (at?: string) => at ? ` on ${at.slice(0, 10)}` : ''
  if (standing(shared) == 'asked') return null
  if (g?.listedAt) {
    return {
      title: `${title} is already listed.`,
      lead: `It was listed${on(g.listedAt)}. Nothing was changed.`,
    }
  }
  if (g?.decision == 'declined') {
    return {
      title: `${title} was already declined.`,
      lead: `It was declined${on(g.reviewedAt)}${
        g.reason ? `: ${g.reason}` : ''
      }. Nothing was changed; its owner can submit it again.`,
    }
  }
  return {
    title: `${title} is no longer asking to be listed.`,
    lead: 'Its owner withdrew the request. Nothing was changed.',
  }
}

// The door the letter points at, with the ticket in hand.
export let door = (token: string, env: Host = {}): string =>
  `${siteUrl(env, REVIEW)}?t=${encodeURIComponent(token)}`
