// Which yaks.app accounts and visitors are nobody's. An account is an address
// or a number. An address on the fleet's bot domain is a test account: its
// sign-in codes land in the tasks graph, so only the fleet can hold one, and
// nothing it makes is a person's work. So is a number of the fleet's own
// (`NUMBERS`). Two addresses there are not throwaways:
// `admin@bot.yak.sh` is the platform's own admin person (D-35373), whom an
// agent runs a platform act as, and whose acts are the platform's, and
// `yourname@bot.yak.sh` holds the demo space (M-37804). An address on `.invalid`
// (RFC 2606) can never read a letter, so nobody can hold it either.
//
// Both sides read the rule from here: `yak admin` (@yaks/admin), which keeps
// an agent on a test account unless the argv says otherwise, and the
// platform, which skips what exists only for a person when nobody is one:
// feedback is kept and never mailed, and a space nobody else is in is deleted
// without a confirmation letter (workers/yak tools.ts).
//
// A visitor Cloudflare verified as a company's bot is nobody's too, and its
// page reports count apart from bugs. So do an agent's check's, except for a
// server failure its page met (report-audience.ts).

export let BOT = '@bot.yak.sh'
export let ADMIN = `admin${BOT}`
export let DEMO = `yourname${BOT}`

// An address we cannot see is not proof, so it reads as somebody's: the safe
// direction to be wrong in.
export let isTestAddress = (address: string): boolean =>
  isFleetAddress(address) && address != ADMIN && address != DEMO

// The numbers the fleet texts and calls from, as the bot domain is the
// addresses it signs in with: the platform's own senders (workers/yak
// wrangler.toml `PHONE_SENDER`, and the toll-free number beside it on its
// Telnyx profile), Shep's line (@yaks/voipms on the box),
// the checks space's line and its bot's phone, and the number bought for
// T-2541's live check. Whoever texts from one is one of our tools, so a
// person the platform makes for it is a test account. A number our tools
// come to text from is added here.
export let NUMBERS: ReadonlySet<string> = new Set([
  '+18663141594',
  '+18557292688',
  '+12692347774',
  '+12692383446',
  '+12694929622',
  '+12692342784',
])

export let isTestNumber = (number: string): boolean => NUMBERS.has(number)

// Whether an address is no person's: any the fleet holds, the admin's and the
// demo's too, or one on `.invalid`. What either does is the fleet's, so a
// count of people (@yaks/visits/funnel-step) leaves it out, though neither is a
// throwaway.
export let isFleetAddress = (address: string): boolean =>
  address.endsWith(BOT) || address.endsWith('.invalid')

// A visit is nobody's when its link names the fleet's own checks as its
// source (`utm_source=agent-check`): an agent checking a live page, through a
// browser or a script that says it is one, tags its visit so, and the funnel
// counts what it does apart from a person's (@yaks/visits/funnel-step), while the
// page's report door files only the server failures it met.
export let CHECK = 'agent-check'

/// checking('https://yaks.app/vale/') -> 'https://yaks.app/vale/?utm_source=agent-check'
/// checking('https://yaks.app/T-9?q=a%20b#top') -> 'https://yaks.app/T-9?q=a%20b&utm_source=agent-check#top'
/// checking('https://yaks.app/?utm_source=meta') -> 'https://yaks.app/?utm_source=meta'
/** The address an agent's check opens: tagged as the fleet's (`CHECK`),
 * unless it names a source of its own, its own words otherwise kept. */
export let checking = (href: string): string => {
  let url = new URL(href)
  if (url.searchParams.has('utm_source')) return url.href
  url.search = `${url.search || '?'}${url.search ? '&' : ''}utm_source=${CHECK}`
  return url.href
}

/** What of a person's row says whether they are anybody's. */
export type Account = {
  newcomer?: { client?: string | null } | null
  email?: { address?: string } | null
  phone?: { number?: string } | null
  test?: unknown
}

/** Whether a person's row is nobody's: a test account (`isTestAddress`,
 * `isTestNumber`), a guest one of the fleet's numbers made (`test`), or a
 * newcomer a browser did not open (`newcomer.client`), such as an agent
 * checking the home page's box. A newcomer from before the box said its
 * client is a person's: the safe direction to be wrong in.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { testIs } from './bots.ts'
 * equal([
 *   { email: { address: 'probe-1@bot.yak.sh' } },
 *   { phone: { number: '+18663141594' } },
 *   { test: {} },
 *   { newcomer: { client: 'agent' } },
 *   { email: { address: 'ann@example.com' } },
 *   { phone: { number: '+12695550142' } },
 *   { newcomer: { client: 'browser' } },
 *   {},
 * ].map(testIs), [true, true, true, true, false, false, false, false])
 * ```
 */
export let testIs = (r?: Account): boolean =>
  isTestAddress(r?.email?.address ?? '') ||
  isTestNumber(r?.phone?.number ?? '') || !!r?.test ||
  ![undefined, null, 'browser'].includes(r?.newcomer?.client)

/** Which accounts `viewer` sees, given the bots (`testIs`) among them: every
 * account, but a bot only to another bot. A bot is invisible to people
 * everywhere: no member, friend, presence, count or Update shows one to a
 * person, and nothing announces it to everyone (no `viewer`). A bot still
 * works as an account, and bots see each other, so a check in a space of bots
 * sees what a person would.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { seenBy } from './bots.ts'
 * let bots = new Set(['probe', 'checks'])
 * let all = ['ann', 'probe', 'checks']
 * equal(all.filter(seenBy(bots, 'ann')), ['ann'])
 * equal(all.filter(seenBy(bots, 'probe')), all)
 * equal(all.filter(seenBy(bots)), ['ann'])
 * ```
 */
export let seenBy =
  (bots: ReadonlySet<string>, viewer?: string) => (other: string): boolean =>
    !bots.has(other) || (!!viewer && bots.has(viewer))
