## Delivery status: `delivered` and `bounced`

The email row is written first and sent afterwards, so a mail server that is
down cannot cause the write to be refused. The outcome is patched onto the same
entity as one of two components:

- `delivered{at}`: the recipient's mail server took it. The email's
  `mail.message_id` is then the Message-ID it was sent with, which other emails
  reference to reply in the same thread.
- `bounced{at, reason}`: it did not arrive: the send failed, or the recipient's
  mail server refused it. That can come after `delivered`, which it replaces.
  Keep provider diagnostics out of the message you show the person.

Until one of them lands, `deliver.accepted` says the mail service has the email,
and `deliver.waiting` says why it is held up. `complained{at}` is added when the
recipient marks it as spam: do not email them again.

An email can also end with neither: its send was cut off, or the provider never
answered, and sending it again could deliver it twice. `deliver` then carries
`unsure` and `stopped`. It may have arrived, so check with the recipient before
sending another copy.

Query them like any other component:

    let stuck = await query('.mail&.bounced&?doc')
    let gone = await query('.mail&.delivered')

`mail_list` returns the same rows from an agent's side, with the outcome on
each, so "did that go out?" is one call.

`mail.to` is set to the address the email was sent to, copied onto the email as
data, so editing the recipient's address later never changes the record of where
an old email went.

Two rules:

- **An email is sent once.** One already carrying `delivered` or `bounced` is
  not sent again, so writing the same bundles twice does not send twice.
- **An email is sent when its `deliver` is written.** Write the draft today and
  the `deliver` next week, and it is sent next week: the send reads the whole
  entity, not only the patch that triggered it.

### Sending later: `deliver{to, at}`

An `at` on `deliver` holds an email or a text until that instant:

    deliver: { to: '$ana', at: '2026-12-27T23:00:00Z' }

No page has to be open. The recipient's address and their agreement to texts are
checked when it goes, so a text to someone who opted out in the meantime is not
sent. Until it goes it can be withdrawn like any queued message. The time is
read when `deliver` is first written; to change it, withdraw the message and
write another.

### Delivery progress and Unsend

Subscribe to the whole outgoing row, including
`deliver{to, at, waiting, tried,
unsure, stopped, withdrawn}`. With
`"@yaks/mail": "platform"` in the app's `package.json`, use the shared helper
for either an email or a text.

    import { deliveryProgress, withdraw } from '@yaks/mail/delivery'
    import { apply } from './api/client.js'

    let { message, canWithdraw } = deliveryProgress(row, 'the mail service')

Show `message` beside the saved item and offer Unsend when `canWithdraw` is
true. On that button's click, read the latest row and submit the conditional
patch.

    let patch = withdraw(row)
    if (patch) await apply(patch, { server: true })

After the store accepts the patch, the recipient and words remain as a draft
with `deliver.withdrawn`. If delivery started first, the patch cannot withdraw
the message. Read the updated status before offering another action. A wait can
end with automatic retries stopped (`deliver.stopped`) or with a handoff
(`deliver.tried`). Only the receipt confirms success.

For email sent through the Operator's Gmail integration, `gmail_send` returns a
saved letter id. The Operator can check `gmail_delivery(letter)` or withdraw a
queued send with `gmail_unsend(letter)`. Check the returned status before saying
the email went out or was withdrawn.
