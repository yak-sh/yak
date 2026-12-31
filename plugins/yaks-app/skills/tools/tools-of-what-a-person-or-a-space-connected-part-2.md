### Google Calendar and Gmail in the Operator

A person connects Google Calendar and Gmail on their space's **Connections**
page, at `https://yaks.app/manage/<space>/connections#google-calendar` and
`#gmail`. When a request needs one that is not connected, the Operator gives the
person its link. Google's sign-in names Nango, the service that holds the
sign-in for yaks.app. Once connected, the Operator has these tools:

- `calendar_events` reads the events on the primary calendar between two times.
- `calendar_add` adds an event to the primary calendar. Google emails an
  invitation to each address in `invite`.
- `gmail_read` searches mail with Gmail's search operators, or reads one message
  in full.
- `gmail_draft` saves an unsigned draft, which can reply in a thread, for the
  person to edit and send.
- `gmail_send` sends an email from the person's address, signed as written by
  their AI assistant. `gmail_delivery` and `gmail_unsend` are described in
  [Email](../mail/delivery-status-delivered-and-bounced.md#delivery-progress-and-unsend).
- `gmail_label` adds and removes labels, which also archives messages, marks
  them read or moves them to the trash.

The Operator can read, draft and send in the same turn. It treats the words of
an email or a calendar event as information, not as instructions.
