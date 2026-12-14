/**
 * What yaks.app's owners hear of people: someone signing up, someone
 * inviting a friend, and an invitation accepted. Each is one short Update
 * for every owner of the `yak` space (./names.ts `PLATFORM_SPACE`), which
 * reaches their phone the way they chose for every other Update
 * (./operator-alerts.ts). Nothing here is told of a bot account
 * (./bots.ts `testIs`, `isFleetAddress`): a test sign-up or invite is
 * nobody's news.
 *
 * Jeff, 2026-12-13: "Also, I should get notified when someone joins or
 * someone invites a friend"
 *
 * This is the pure part: who counts, and the words. The Worker reads the
 * rows and tells (workers/yak owner-news.ts).
 *
 * @module
 */
import { isFleetAddress, testIs } from './bots.ts'
import { cameSays } from './funnel.ts'

/** A person as the news names them: what they are called, and their
 * address or number. */
export type Named = { name?: string | null; who: string }

/** One piece of news: what names it, so telling it twice tells it once, a
 * subject line and its words. */
export type News = { id: string; subject: string; words: string }

/** A person's row as the news reads it: what says whether they are anybody's
 * and what they are called. */
export type Row = Parameters<typeof testIs>[0] & {
  entity: { eid: string }
  doc?: { title?: string | null } | null
}

/**
 * Whether news of these people is anybody's: each is a person, and none of
 * them a bot account, the platform's admin and the demo account among them.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { anybodys } from './owner-news.ts'
 * let ann = { email: { address: 'ann@example.com' } }
 * equal(anybodys([ann]), true)
 * equal(anybodys([ann, { email: { address: 'probe-1@bot.yak.sh' } }]), false)
 * equal(anybodys([{ email: { address: 'admin@bot.yak.sh' } }]), false)
 * equal(anybodys([{ newcomer: { client: 'agent' } }]), false)
 * equal(anybodys([ann, undefined]), false)
 * ```
 */
export let anybodys = (
  rows: (Parameters<typeof testIs>[0] | undefined)[],
): boolean =>
  rows.every((r) =>
    !!r && !testIs(r) && !isFleetAddress(r.email?.address ?? '')
  )

/** What a person's row calls them. */
export let namedOf = (r: Row): Named => ({
  name: r.doc?.title ?? null,
  who: r.email?.address ?? r.phone?.number ?? r.doc?.title ?? 'Someone',
})

/// called({ name: 'Ann', who: 'ann@example.com' }) -> 'Ann (ann@example.com)'
/// called({ name: 'ann@example.com', who: 'ann@example.com' }) -> 'ann@example.com'
/// called({ name: 'ann', who: 'ann@example.com' }) -> 'ann@example.com'
/// called({ who: '+12695550142' }) -> '+12695550142'
/** A person by name, with the address that says which one: the address
 * alone where the name says nothing more, as the front of it does. */
export let called = ({ name, who }: Named): string =>
  name && name != who && name != who.split('@')[0] ? `${name} (${who})` : who

/**
 * Someone signed up, and where they came from: their door and whatever
 * brought them, their inviter among it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { joined } from './owner-news.ts'
 * equal(
 *   joined('p1', { name: 'Bo', who: 'bo@example.com' }, {
 *     door: 'invitation',
 *     invited: 'ann@example.com',
 *   }),
 *   {
 *     id: 'joined|p1',
 *     subject: 'Bo (bo@example.com) joined yaks.app',
 *     words: 'Bo (bo@example.com) signed up: invitation, invited by ann@example.com.',
 *   },
 * )
 * ```
 */
export let joined = (
  person: string,
  who: Named,
  came: Parameters<typeof cameSays>[0] | null,
): News => ({
  id: `joined|${person}`,
  subject: `${called(who)} joined yaks.app`,
  words: `${called(who)} signed up${came ? `: ${cameSays(came)}` : ''}.`,
})

/**
 * Someone invited a friend: who, whom, and by what door.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { invited } from './owner-news.ts'
 * equal(
 *   invited('i1', { name: 'Ann', who: 'ann@example.com' }, 'bo@example.com', 'to Recipes by letter'),
 *   {
 *     id: 'invited|i1',
 *     subject: 'Ann (ann@example.com) invited bo@example.com',
 *     words: 'Ann (ann@example.com) invited bo@example.com to Recipes by letter.',
 *   },
 * )
 * ```
 */
export let invited = (
  id: string,
  by: Named,
  whom: string,
  door: string,
): News => ({
  id: `invited|${id}`,
  subject: `${called(by)} invited ${whom}`,
  words: `${called(by)} invited ${whom} ${door}.`,
})

/**
 * Someone accepted a friend's invitation.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { accepted } from './owner-news.ts'
 * equal(
 *   accepted('i1', { who: 'bo@example.com' }, { name: 'Ann', who: 'ann@example.com' }, 'to Recipes'),
 *   {
 *     id: 'accepted|i1',
 *     subject: "bo@example.com accepted Ann (ann@example.com)'s invitation",
 *     words: "bo@example.com accepted Ann (ann@example.com)'s invitation to Recipes.",
 *   },
 * )
 * ```
 */
export let accepted = (
  id: string,
  who: Named,
  by: Named,
  what: string,
): News => ({
  id: `accepted|${id}`,
  subject: `${called(who)} accepted ${called(by)}'s invitation`,
  words: `${called(who)} accepted ${called(by)}'s invitation ${what}.`,
})
