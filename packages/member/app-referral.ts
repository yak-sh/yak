import { parseUrl } from '@yaks/fp'
import { INVITE } from '@yaks/platform/names'
import { referredBy } from './referral-link.ts'

let referralLink = (
  href: string,
  origin: string,
  base: string,
  name: 'from_app' | 'from_space',
  eid: string,
): string => {
  let to = parseUrl(href, base)
  if (
    !to || to.origin != origin || to.username || to.password ||
    to.pathname == INVITE || referredBy(to)
  ) return href
  to.searchParams.set(name, eid)
  return to.href
}

/** Carry the app that links to the platform. An invitation or a link that
 * already identifies its source keeps that source. */
export let appReferralLink = (
  href: string,
  app: string,
  origin: string,
  base = origin,
): string => referralLink(href, origin, base, 'from_app', app)

/** Carry the space that links to the platform, without replacing an
 * invitation or an existing referral. */
export let spaceReferralLink = (
  href: string,
  space: string,
  origin: string,
): string => referralLink(href, origin, origin, 'from_space', space)
