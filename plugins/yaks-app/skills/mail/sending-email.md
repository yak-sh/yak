## Sending email

Sending an email takes three things, written in one `apply` call:

- **The recipient, as an entity with `email{address}`.** An email is addressed
  to an entity, not to a string, so a person in the app's store is one row, and
  the emails to them reference it.
- **The email: `doc{title, body}`**: the subject and the body, with the body in
  markdown.
- **The request to send it: `deliver{to}`**, naming that recipient. This
  component is what sends the email. `doc` + `mail` without `deliver` is a
  draft, stored and never sent.

From the page:

    import { apply } from './api/client.js'

    await apply([
      { entity: { eid: '$ana' },
        email: { address: 'ana@example.com' } },
      { entity: { eid: '$note' },
        doc: { title: 'Your order is on its way',
               body: 'Two jars of marmalade, posted Tuesday.\n\n' +
                     'Reply to this letter if anything is wrong.' },
        mail: {},
        deliver: { to: '$ana' } },
    ])

`$ana` and `$note` are aliases local to that one `apply` call; `saved.aliases`
maps each to the eid it minted (<https://yaks.app/docs/store.md>). A recipient
you already have is named by its eid instead, and the same entity is the
recipient of every later email.

`graph_apply` writes exactly the same rows from the agent's side, which is how
to send an email without a page open. `store_mail_send(app, to, subject, body)`
makes those same writes in one call (it finds or writes the recipient for you),
and `mail_list(app, direction)` reads the mailbox back, newest first. Both work
on an app's mailbox, never on a person's own: "check my email" with no app named
means the person's own email account, which is somewhere else entirely.

**The platform sets `mail.from`.** Leave `mail: {}` empty. The app sends from
its own address, or from the primary address of the space's Gmail mailbox. Set
`mail.name` to include a display name. An app with a domain that sends mail may
name one of its addresses there as `mail.from` (`hello@example.org`); any other
`mail.from` is replaced by the app's own address.

**The body is markdown, rendered into two parts**: a plain text part and a small
HTML part. Headings, bullets, links, bold, italic and code are supported, and
nothing else; markup in the body is escaped rather than sent as markup, and only
an absolute `http`, `https`, `mailto` or `tel` link becomes an anchor.

Each email goes to one recipient. There is no cc or bcc: a note to forty people
is forty emails, one entity each, which also makes "who was sent it, and when" a
query afterwards.
