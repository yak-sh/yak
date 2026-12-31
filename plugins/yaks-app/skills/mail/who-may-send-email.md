## Who may send email

Writing an email row is an ordinary write. _Sending_ it (writing the `deliver`
component) is allowed only to a member who may write: an owner or an editor.

This is deliberately stricter than the app's own access. An `open` app accepts
an anonymous visitor's writes by design, but an email does not stay in the app:
it is sent under yaks.app's name, DKIM-signed by yaks.app. Without this rule, an
open app would be an open relay.

So a signed-out visitor's write carrying `deliver` is refused whole (403,
`Denied`), and nothing in it is saved, the email included. The same visitor's
write without `deliver` is written as usual.

Notice subscriptions use the fixed confirmation letter described below; they
allow a visitor to request consent without choosing an outgoing subject or body.

An app's own `worker.js` does not bypass this: `env.STORE` reads and writes as
the person viewing the page, so a route called by a visitor makes a visitor's
write there too (<https://yaks.app/docs/code.md>). When an app wants a visitor's
action to result in an email, it has two ways:

- **The worker sends it through `env.APP`.** `env.APP` writes as the app itself
  with the `editor` role, so it may write `deliver`. This is how an app emails
  its own customers: a receipt, a reminder from a wake, a link to their album.
  Signing customers in is yaks.app's, never a code the app mails
  (<https://yaks.app/docs/store.md#signing-in-your-apps-customers>). The worker
  decides who gets a letter and what it says, after its own check has passed, so
  a visitor never chooses the recipient or the body:

      await env.APP.fetch('/apply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entities: [
          { entity: { eid: '$host' }, email: { address: host } },
          { entity: { eid: '$note' },
            doc: { title: 'Your album is ready', body: 'Open it at ' + link },
            mail: {},
            deliver: { to: '$host' } },
        ] }),
      })

- **A member or an agent sends it.** The visitor writes the _row_ (the sign-up,
  the order, the question), and a member's own action, or an agent with
  `graph_apply`, turns it into an email.
