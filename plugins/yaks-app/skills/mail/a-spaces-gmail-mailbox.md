## A space's Gmail mailbox

A space can send and receive its mail as one of its Gmail accounts, such as a
Google Workspace address. An owner connects Gmail on the space's **Connections**
page, signed in as that account, and presses **Use as mailbox** on its card,
which then says it is the space's mailbox. Mail to it arrives in the space's
home app, or its first app. Nothing is set up first, and Gmail handles delivery
on the domain's existing mail records.

`space_gmail_mailbox(space, app, address)` chooses the account and receiving app
by address, before or after it is connected. One not yet connected waits on the
Connections page for an owner to press **Connect** and sign in as that address;
only that address becomes the mailbox.

After the first successful poll, the receiving app and every member's Operator
send through Gmail. The primary account is the default sender. A space owner can
choose another sender address verified under **Send mail as** in Gmail.

When an owner asks the Operator to read, draft or label mail, it uses this
account, ahead of the space's other Gmail accounts and the owner's own.

The receiving app's `mail_list` shows incoming email, including replies to
Operator letters. A reply from the original recipient also reaches the member
whose Operator sent the letter. The platform checks Gmail for new messages every
five minutes. It starts at Gmail's current history position and skips messages
from before activation.

Add an alternate address to the account in Google Workspace and verify it in
Gmail before using it.
[Workspace email aliases](https://support.google.com/a/answer/33327) and
[Gmail Send mail as](https://support.google.com/mail/answer/22370) describe the
steps.
