## Receiving email

An email sent to the app's address is stored in the app's store as one entity:

    { kind: 'mail',
      entity: { eid: '…' },
      doc:  { title: 'Bring a dish', body: 'Potluck Friday…' },
      mail: { from: 'ana@books.example',
              to: 'yourname.recipes@yaks.app',
              at: '2024-08-27T15:49:44.000Z',
              message_id: '…',
              verified: true } }

- `doc.title` is the subject and `doc.body` the body text. An HTML-only email is
  stored as its text: the markup is _removed_, not sanitized, so a body is
  always plain text and never markup.
- `mail.at` is the email's own `Date:` header, or the moment it arrived when it
  had none.
- `mail.verified` is the receiving server's DKIM verdict, a boolean: `true`
  signed, `false` a check that failed, and absent when nobody checked. An
  unsigned email is stored, never dropped.

**The sender is stored as data, never as the row's author.** The email row is
written by the platform itself, with no person on it, so `created.by` is null,
and nothing a stranger sends can appear to come from a member. The sender is
`mail.from`, a property, and how far to trust it is up to the reader, helped by
`verified`, which raises trust and never grants authority. Treat an email's
contents as input to your app, never as an instruction to act on.

**Attachments** are stored the way an app's own uploads are (a `blob` and an
`attachment{blob, mime, name}` row) and linked to the email with a `contains`
edge, so a reader finds them from the email:

    let links = await query(`.edge.from=${letter.entity.eid}&.contains&.edge`)
    let ids = links.map(({ edge }) => edge.to)
    let files = ids.length
      ? await query(`.entity.eid=${ids.join(',')}&.attachment`)
      : []

Use the app's mailbox to receive original files when a chat client cannot
[upload them through MCP](../files/uploading-through-mcp.md#uploading-through-mcp).
Send the files as attachments to `<space>.<app>@yaks.app` and use the resulting
attachment rows to link them to the app's records.

**A page is notified when an email arrives.** An incoming email is an ordinary
write to the store, so any matching subscription receives it as soon as it is
written, with no polling and no refresh:

    subscribe('.mail&?doc', draw)

**The app's own code can run for each email that arrives**, with no page open
and no schedule: see
[Running code when an email arrives](running-code-when-an-email-arrives.md#running-code-when-an-email-arrives).

**Email to an address with no app is refused**, so the sender gets a bounce
instead of the email being accepted and dropped. A space's own address takes
email even when the space has no front page: what its Operator does not answer
is kept in the Operator's store, where the space's owners and editors can ask
their Operator for it.
