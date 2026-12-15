import { parts, sendable } from '@yaks/mail/addr'

let shared = new Set([
  'aol.com',
  'att.net',
  'bot.yak.sh',
  'comcast.net',
  'fastmail.com',
  'gmail.com',
  'gmx.com',
  'gmx.de',
  'googlemail.com',
  'hotmail.com',
  'hotmail.co.uk',
  'icloud.com',
  'live.com',
  'mail.com',
  'me.com',
  'msn.com',
  'outlook.com',
  'pm.me',
  'privaterelay.appleid.com',
  'proton.me',
  'protonmail.com',
  'qq.com',
  'tuta.com',
  'verizon.net',
  'yahoo.com',
  'yahoo.co.jp',
  'ymail.com',
  'zoho.com',
])

/** What an Operator needs for a first reply. Share only the domain for a
 * public lookup. The person's display name is already in the input framing. */
export let startingContext = (email: string | null, empty: boolean): string => {
  let domain = email && sendable(email) ? parts(email)?.[1].toLowerCase() : null
  return [
    "This is the person's first message to their own Operator.",
    empty ? 'Their space has no apps yet.' : '',
    domain && !shared.has(domain) && !domain.endsWith('.invalid')
      ? `Their verified email domain, for a public lookup after your opening words, is ${domain}.`
      : 'There is no email domain to research.',
  ].filter(Boolean).join(' ')
}
