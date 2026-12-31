## Delivery status: `delivered` and `bounced`

The text row is written first and sent afterwards. The outcome is patched onto
the same row as one of:

- `delivered{at}`: it was handed to the carrier. `text.from` is then the number
  it left from, `text.to` the number it went to, and `text.message_id` the
  provider's id.
- `bounced{at, reason}` records a refusal or a failure to confirm delivery. A
  carrier may have accepted a text even if confirmation never arrived. Check
  before sending another copy.

  let stuck = await query('.text&.bounced&?doc')

A text is sent once. One already carrying `delivered` or `bounced` is not sent
again, so writing the same rows twice does not text twice. When the carrier
takes a text but is slow to say so, the row carries `deliver.unsure` and no
outcome for up to an hour, while yaks.app looks for it among the carrier's sent
texts; it is never sent a second time.

Use
[delivery progress and Unsend](../mail/delivery-status-delivered-and-bounced.md#delivery-progress-and-unsend)
on each outgoing text. Withdrawing a queued text keeps its recipient and words
as a draft. In a group send, each recipient has a separate outcome. A delay for
one person leaves the others free to receive their texts.

Before the Operator writes to a verified email address or phone number on the
account it serves, its message history includes yaks.app's platform emails and
texts to that account. Sign-in and contact-code emails are excluded. Texts that
carry a code record that a code was sent, not the code itself. Action links in
platform messages are not included in the history. The history also includes
letters delivered to the verified account from the operations mailbox.
Notifications and questions the Operator sent that person are included too,
whichever way they arrived. `gmail_send`, `notification_send` and `decision_new`
show the history before they send, as `text_send` does.

For the Operator's own `text_send` and `phone_send`, the Operator can check
`text_status(id)` with the saved text id or request withdrawal with
`text_status(id, unsend: true)`. The returned status says whether the text
remains a draft or delivery already started.

An Operator's text too long to go whole is cut to fit and ends with a link to
the whole message. The link opens without signing in for 30 days after the text
is sent; after that it says it has expired and who to ask. The send's result
tells the Operator it was cut and how long the link stays open.
