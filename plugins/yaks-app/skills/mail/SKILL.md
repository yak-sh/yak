---
name: mail
description: "Email (yaks.app). Sending and receiving email from an app: the app's email address (<space>.<app>@yaks.app, and <app>@<space>.yaks.app at its subdomain), the rows that send an email and who may send one, the delivered and bounced rows that record the outcome, replies and threading, how incoming email is stored with its attachments, running the app's worker.js for each email that arrives, the monthly email limit, confirmed email subscriptions for notices declared with notice: true, unsubscribe links, and what yaks.app email does not support."
---

# Email

Every yaks app has its own email address and mailbox. It can send email (an
order confirmation, a weekly note to a list, a reply to somebody who wrote in),
and email sent to its address is stored in its store as rows the page can draw.

Both sending and receiving go through the app's store. There is no email API to
call and no key to set: an email you send is an entity you write, and an email
that arrives is an entity you read. So "did that go out?" and "what came in?"
are queries.

Back to the map: <https://yaks.app/docs.md>

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [The app's email address](the-apps-email-address.md)
- [Sending email](sending-email.md)
- [A space's Gmail mailbox](a-spaces-gmail-mailbox.md)
- [Email subscriptions for notices](email-subscriptions-for-notices.md)
- [Who may send email](who-may-send-email.md)
- [Who can read an email](who-can-read-an-email.md)
- [Delivery status: delivered and bounced](delivery-status-delivered-and-bounced.md):
  Sending later: deliver{to, at}; Delivery progress and Unsend
- [Receiving email](receiving-email.md)
- [Running code when an email arrives](running-code-when-an-email-arrives.md):
  Testing incoming email
- [Replies and threading](replies-and-threading.md)
- [Monthly email limits](monthly-email-limits.md)
- [What is not supported](what-is-not-supported.md)
