# @yaks/identity

Who is asking a hosting platform: sign-in by code, link and passkey, the session
token, admitting a caller to the space or app a call names, and a person's
account and profile pages. It reads the directory, addresses, cookie and seal of
a hosting platform from [@yaks/platform](../platform/README.md), which does not
import it. The host supplies the storage, the directory, the mail and each
provider's settings.

## Terms

- A **sign-in code** is six digits sent to an email address or mobile number,
  spent once (`./signin`, `./signin-rules`).
- A **sign-in link** is one click in place of a code, once or standing
  (`./link`). It opens on the platform's own address, never an app's, whose code
  could read it. One asked for on an app's page carries the errand that brings
  the person back there (`./signin-page`).
- A **sign-in email** is an address a person proved earlier and still signs in
  with after another took its place as their `email{address}`. It is a
  [@yaks/key](../key/README.md) row, `key{of, value}` with `signin_email{}`, and
  `emailLine` (`./signin-rules`) finds a person by either.
- A **removed address** is one a person took off their account
  (`./address-removal`), kept as
  `signin_removed{person, email, phone, promoted,
  until}`. Each address that
  remains is sent a link that puts it back until then (`./addresses`).
- A **session token** is the sealed `{person, space, exp}` a platform cookie
  carries (`./token`), over @yaks/platform's seal.
- A **grant** is the short-lived bearer the CLI and a sandbox sign in with,
  revocable by its directory row (`./grants`).
- A **handoff** carries a sign-in to a space's own hostname (`./handoff`).

## Sessions

`sign` and `verify` make and read a session token, and `cookie` is the header
that sets one.

```ts
import { sign, verify } from '@yaks/identity/token'
import { equal } from '@yaks/testing'

let exp = 2_000_000_000
let session = await sign({ person: 'p1', space: null, exp }, 'secret')
equal((await verify(session, 'secret'))?.person, 'p1')
equal(await verify(session, 'another'), null)
equal(await verify(session, 'secret', (exp + 1) * 1000), null)
```

## Plugin

The package is the store plugin a hosting platform lists. `./vocab` declares
guest-write registration, directory attribution and `signin_email`. `./graph`
asks and guesses a sign-in code inside the directory's own write. A host adds
`./effects` over `./attribution-effects`, which records a browser's guest writes
and gives them their author once it signs in.

## Modules

Each name is `@yaks/identity/<name>`.

- Signing in: `signin-door` (every way in and where it lands, `signInOf` over
  the directory, mail, phones and pages a host lends), `signin`, `signin-rules`,
  `signin-preview` (what a shared sign-in link says of where it leads),
  `space-name` (what a stranger may be told a space is called), `signin-page`
  (an app's own sign-in page), `signin-copy`, `signin-provider`, `oidc`
  (Continue with Google or Apple), `identity-routes`, `identity-ui`,
  `identity-consent`, `link`, `handoff`, `passkeys` and `passkey-browser`.
- Callers and credentials: `asking` (who a request is from, by cookie, OAuth
  token or grant), `session` (the session cookie's life), `token`, `grants`
  (`keyring` is what a sandbox host lends @yaks/platform's workbench),
  `admission`, `authorization` (which `Authorization` values must not reach app
  code), `socket-bearer` and `socket-door`.
- Connected agents: `oauth-door` (the OAuth 2.1 door, over the directory and
  pages a host lends), `connector-grants` (whether a connector's token still
  stands), `connected` (the agents and services holding a person's grants) and
  `agent-rows` (those agents as a page's rows).
- A browser: `attribution`, `attribution-effects`, `signed-in` and `place` (a
  signed-in browser in a person's words), and `site-data` (whose storage a
  hostname holds).
- Directory rows and words: `browser-session-rows` and `browser-sessions`, which
  hold, weigh and cancel a person's browser sessions, `phone-contact`, which
  proves a new number by a texted code, `confirm`, the emailed link that lets a
  person do what an agent may only ask for, and `consent`, the words of the
  consent box.
- Account and profile pages: `account-view`, `account-browser`, `customer-view`,
  `profile-view`, `profile-browser`, `skins` and `skin-assets`. Their rows are
  `@yaks/dashboard/account-rows`.

Profile picture editing is in `profile-picture-view` and
`profile-picture-browser`. The browser crops the photo before sending it.
`profile-picture` stores that crop in the person's account blob prefix and
serves it only at the current picture address.
