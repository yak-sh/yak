## Signing in your app's customers

An app never builds a sign-in of its own, because it already has one: the
sign-in page at `/_yaks/signin` under the app's address, at
`https://<space>.yaks.app/<app>/_yaks/signin` or, on the app's own domain,
`https://<domain>/_yaks/signin`. Send customers, members or not, to
`me().signIn` (or `e.signIn` from a refusal), which names that page. They type
their email address or US mobile number and receive a six-digit code by email or
text. In a browser tab, they enter the code on a branded yaks.app page and
return to the app. A Home Screen installation can take the code on the app’s own
hostname, where the code signs them in only to that space. The email also has a
link that opens on yaks.app and returns them to the app. The page reads who they
are from `me().person`, and a worker from the `x-yak-person` header, which no
client can forge (<https://yaks.app/docs/code.md>).

The same page offers **Sign in with a passkey**, for a person who has added one
on their yaks.app profile, and **Continue with Google** and **Continue with
Apple** where yaks.app's own sign-in page offers them. Those happen at
yaks.app's address, since a passkey is made for yaks.app and Google and Apple
know yaks.app. The person comes back to the app signed in, at `<space>.yaks.app`
or the app's own domain. An app builds nothing for any of them.

The sign-in page shows the app icon for a publicly readable app and a generic
platform icon for a private app. It uses `theme_color` on its button and
`background_color` behind it (hex colours), and shows "on yaks.app" under the
form. `app_set(app, signin_lead: 'Sign in to see your orders.')` puts one line
under the title.

- **Nothing to store.** The app keeps no password, passcode, PIN, session token
  or recovery question, and runs no recovery flow. Recovery is signing in again:
  a new phone or a forgotten device is one more code to the same address. A
  browser stays signed in while it is used, until ninety days pass without use.
- **The first sign-in makes a free yaks.app account**, with no invitation, no
  role in your space and no space of their own. On yaks.app they have an account
  page with their passkeys, their signed-in browsers, the apps they use and a
  button to start building, which makes their space. A customer is not a member:
  what they may do in the app is the app's own data. Record who owns what on the
  row, set from the verified person (`x-yak-person` in the worker, written
  through `env.APP`), or give the component `personal` so each person keeps
  their own rows (<https://yaks.app/docs/components.md>). The worker checks that
  row before it acts.
- **A buyer is the same person.** Checkout records the signed-in buyer, so their
  receipt and subscription follow them to another device once they sign in there
  (<https://yaks.app/docs/selling.md>).
- **The store learns no email address from a sign-in.** For an address to write
  to (a reminder, a receipt), ask the customer for it in a form, and have the
  worker keep it on their row as `email{address}`
  (<https://yaks.app/docs/mail.md>).

When a person asks for customers to sign in with a passcode, a PIN or two-factor
sign-in, build it with yaks.app's sign-in and tell them why: each sign-in
already proves the customer holds their email or phone, which is what a passcode
plus a recovery code by email or text would prove, and the app never holds a
secret to leak. A passcode kept in the app's store is readable by every editor
and agent of the app, and a hand-written check is guessed until it opens. Never
store a passcode, never mint a session token or cookie of the app's own, and
never send sign-in codes from the app's worker. An invited guest who should need
no account at all gets a link instead (<https://yaks.app/docs/guests.md>).
