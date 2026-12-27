// The seal the platform signs its own values with: a signed JSON value, one
// named use each. A person's session is one of them (@yaks/identity/token), and
// so are the grant an app's own Worker carries back through its service binding
// (workers/yak/dispatch.ts), the CLI's bearer, a sign-in link, the
// custom-domain handoff and a letter's tickets.
//
// Every seal names what it is for (`Use`), and every open names the one use it
// accepts. Each use signs under its own key, derived from the one secret, so a
// value sealed for one use fails the mac as any other. Without that, anything
// carrying a person and an expiry was a session: the grant an app's worker is
// handed for every signed-in visitor, set as a cookie, renewed into a
// ninety-day session and minted a standing link (T-37873).
//
// The protocol itself is @yaks/secrets/signed's, a use signing under the label
// `yaks.app/<use>`. Nothing here reads a cookie or an env.
import type { Sealer, Ticket } from '@yaks/mail/notices'
import {
  labelKey,
  openedWith,
  secretKey,
  signedWith,
} from '@yaks/secrets/signed'
import { oldUse, today } from './token_legacy.ts'

/** The moment the last token sealed with no use was minted, rounded up. */
export { CUT } from './token_legacy.ts'

/** What a sealed value is for: one word per kind of token the kernel mints.
 * A new kind of token is a new word here, never a reuse of an old one. */
export type Use =
  | 'visitor-chat' // private session identity for an embedded conversation
  | 'app-agent' // one app's data and commands on a person's behalf
  | 'agent-consent' // a choice on the signed-in approval page
  | 'tool-result' // a pending result for one authenticated tool caller
  | 'artifact' // one private app artifact, expiring provider fetch authority
  | 'gift' // a donor's way to their monthly gift's portal, from its receipt
  | 'notice' // an email subscription's confirmation or unsubscribe link
  | 'letters' // a member's one-click unsubscribe from yaks.app's letters
  | 'feedback' // a private receipt for one signed-out support thread
  | 'tracker' // short-lived authorization for one independent tracker store
  | 'operator-panel' // an app writer's session in the Operator frame
  | 'session' // the platform cookie (`sign`, `verify` below)
  | 'script-browser-session'
  | 'managed-browser'
  | 'browser-pilot-challenge'
  | 'browser-pilot-account'
  | 'admin-browse' // one browser visit to the platform's admin pages
  | 'browser' // a signed-out browser's instrument, never a person
  | 'press' // a stranger's press of "Make your own copy" (install.ts)
  | 'instrument' // an MCP session's instrument, bound to its signed-in caller
  | 'visit' // an app's worker acting as its visitor (dispatch.ts)
  | 'grant' // the CLI's bearer (grants.ts)
  | 'link' // a sign-in link, once or standing (link.ts)
  | 'address' // putting a removed sign-in address back (@yaks/identity/address-removal)
  | 'app-signin' // a sign-in an app's page sent to yaks.app (signin-page.ts)
  | 'handoff' // custom-domain sign-in (handoff.ts)
  | 'handoff-consent' // a person's click to sign in on a custom domain
  | 'consent' // the OAuth consent form (identity.ts)
  | 'erase' // a space's deletion ticket (erase.ts)
  | 'confirm' // an act only a person may confirm (@yaks/identity/confirm)
  | 'review' // a gallery review ticket (@yaks/gallery/review-ticket)
  | 'invite' // an invitation's accept link (workers/yak/invite.ts)
  | 'page' // a sandboxed app's page speaking to its own API (page-token.ts)
  | 'service' // retained cross-app customer authority, rechecked against its connection
  | 'service-request' // an app's request for a person's service operations
  | 'service-consent' // approval from the platform's service consent page
  | 'connect' // a connection's sign-in, on its way back (connections.ts)
  | 'approving' // an account's answer to a brokered connect held for it (connections.ts)
  | 'line' // a person's own number's SMS callback (@yaks/connections/own-numbers)
  | 'held' // a number a space bought's SMS callback (numbers.ts)
  // a call's audio stream, from its ring to its space
  // (@yaks/operator/operator-call-doors)
  | 'call'
  | 'screen' // a TV's code and the pairing it finds by it (screen.ts)
  | 'oidc' // a sign-in at another provider, on its way back (oidc.ts)
  | 'passkey' // a passkey ceremony's challenge, between its two posts (passkeys.ts)
  | 'recovery' // a change of a space's recovery keys, until its passkey answers (recovery.ts)
  // a tap approving one act asked for by text
  // (@yaks/operator/operator-approval-answer)
  | 'approval'
  | 'machine' // a linked machine's own token (machine-link.ts)
  | 'pass' // the passes a browser holds on one app (passes.ts)

type Obj = Record<string, unknown>

// The use's own key, under its label. One secret to hold and rotate, and no
// two uses that can verify each other.
let key = (secret: string, use: Use) => labelKey(secret, `yaks.app/${use}`)

// A value nobody but this secret can have written, for this use alone:
// `<body>.<mac>`, the body base64url JSON and the mac HMAC-SHA256 over the
// body text under the use's key. What is sealed is the caller's to shape, and
// its expiry is the caller's to check.
export let seal = async (
  use: Use,
  value: unknown,
  secret: string,
): Promise<string> => signedWith(await key(secret, use), value)

// What was sealed for this use, and whether it was sealed the way tokens were
// before 2c05d0f6: under the raw secret, accepted only when its claims are
// this use's old shape and no other's (token_legacy.ts, deleted after
// 2027-09-22T20:00Z by T-37927).
export let open = async (
  use: Use,
  sealed: string,
  secret: string,
): Promise<{ value: unknown; legacy: boolean } | null> => {
  let value = await openedWith<Obj>(await key(secret, use), sealed)
  if (value != null) return { value, legacy: false }
  let old = await openedWith<Obj>(await secretKey(secret), sealed)
  return old != null && oldUse(old) == use
    ? { value: today(use, old), legacy: true }
    : null
}

/** The seal before 2c05d0f6, for a test to mint an old token with. */
export let sealedOld = async (
  value: unknown,
  secret: string,
): Promise<string> => signedWith(await secretKey(secret), value)

// What was sealed, or null for anything but a well-formed value sealed for
// this use under this secret.
export let opened = async <T>(
  use: Use,
  sealed: string,
  secret: string,
): Promise<T | null> => ((await open(use, sealed, secret))?.value as T) ?? null

/** What an app's notices seal their subscription links with
 * (@yaks/mail/notices `Sealer`). */
export let noticeSeals = (secret: string): Sealer => ({
  seal: (ticket) => seal('notice', ticket, secret),
  opened: (raw) => opened<Ticket>('notice', raw, secret),
})
