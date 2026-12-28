// A request still waiting for its gallery review goes back to whoever reviews
// it, once for each week it has waited. A request stands until it is answered,
// so its first letter being closed or lost must not be the end of it.
import type { Directory } from '@yaks/directory/directory'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Letter } from '@yaks/mail/directory-letter'
import { toPlatform } from '@yaks/mail/platform-letter'
import { type Host, replyTo } from '@yaks/platform/host'
import { ours, type Submission, submission } from './gallery-review.ts'
import { appReviewLetter, ownerLetter } from './review-letters.ts'
import { skillLetterFor } from './shared-skill.ts'

let WEEK = 7 * 24 * 60 * 60_000

/** The id of the letter owed for the week `at` has waited through by `now`,
 * or null in its first week. The same week answers the same id, so a letter
 * already written is not written again.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { owed } from './review-reminders.ts'
 * let at = { eid: 'a', asked: '2026-12-01T00:00:00Z', version: 1 }
 * let on = (day: string) => owed(at, Date.parse(day))
 * equal(on('2026-12-07'), null)
 * equal(on('2026-12-08') == on('2026-12-14'), true)
 * equal(on('2026-12-08') == on('2026-12-15'), false)
 * ```
 */
export let owed = (at: Submission, now: number): string | null => {
  let weeks = Math.floor((now - Date.parse(at.asked)) / WEEK)
  return weeks >= 1
    ? derivedEid(`gallery reminder|${at.eid}|${at.asked}|${weeks}`)
    : null
}

/** What reminding reads and writes. */
export type Reminding = {
  env: Host & { SESSION_SECRET?: string }
  directory: Pick<
    Directory,
    'offers' | 'skillOffers' | 'owners' | 'platform'
  >
  /** which of these letters are already written */
  written: (eids: string[]) => Promise<Set<string>>
  apply: (rows: Bundle[]) => Promise<unknown>
  now: number
}

/** Write the letter each waiting request is owed by now. A release nobody has
 * read, from outside yaks.app, goes to the agents; the rest to its owner. */
export let remind = async (
  { env, directory, written, apply, now }: Reminding,
): Promise<void> => {
  let [apps, skills] = await Promise.all([
    directory.offers(),
    directory.skillOffers(),
  ])
  let due = [
    ...apps.map(({ space, app }) => ({
      space,
      shared: app,
      letter: (owner: string, unread: boolean): Promise<Letter> | Letter =>
        unread
          ? appReviewLetter(env, space, app, owner)
          : ownerLetter(env, space, app, owner, app.gallery?.code),
    })),
    ...skills.map(({ space, skill }) => ({
      space,
      shared: skill,
      letter: (owner: string, unread: boolean): Promise<Letter> | Letter =>
        skillLetterFor(env, { space, skill, owner }, unread),
    })),
  ].flatMap((one) => {
    let at = submission(one.shared)
    let eid = at && owed(at, now)
    return eid ? [{ ...one, eid }] : []
  })
  if (!due.length) return
  let had = await written(due.map(({ eid }) => eid))
  for (let { eid, space, shared, letter } of due) {
    if (had.has(eid)) continue
    let read = shared.gallery?.version != null &&
      shared.gallery.version === shared.published?.version
    let l = await letter(
      space.title || space.slug,
      !read && !await ours(directory, space),
    )
    await apply(
      toPlatform([l.to].flat()[0], eid, {
        subject: l.subject,
        body: `This request has waited since ${
          shared.gallery!.askedAt.slice(0, 10)
        } and still needs an answer.\n\n${l.body}`,
        name: 'yaks.app',
        reply: l.replyTo ?? replyTo(env),
        at: new Date(now).toISOString(),
      }),
    )
  }
}
