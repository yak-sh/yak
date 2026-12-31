## What is not supported

- **Outgoing attachments.** An email is sent as a subject and a body. To send
  somebody a file, upload it and put the link in the body
  (<https://yaks.app/docs/files.md>).
- **Custom HTML.** The body is markdown and the HTML is generated from it; there
  is no way to supply your own template.
- **cc, bcc, or several recipients.** Each email has one recipient and is sent
  from one of the app's own addresses.
- **Sending by anonymous visitors.** A visitor's own write cannot send an email,
  from a page or through a worker route that writes as them. Store their write,
  and send from the worker through `env.APP` or from a member's side ("Who may
  send email", above).
