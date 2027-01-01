---
doc:
  title: Email
guide:
  slug: mail
  asks:
    - say: 'When an email arrives for a retreat signup, show it in that app’s inbox without setting up a second mailbox.'
      needs: ['tool:mail_list']
  brief: sending and receiving email at an app's own address, running the app's own code when an email arrives, and who can read email
  description: >-
    Sending and receiving email from an app: the app's email address
    (<space>.<app>@yaks.app, and <app>@<space>.yaks.app at its subdomain),
    the rows that send an email and who may send
    one, the delivered and bounced rows that record the outcome, replies and
    threading, how incoming email is stored with its attachments, running the app's
    worker.js for each email that arrives, the monthly
    email limit, confirmed email subscriptions for notices declared with
    notice: true, unsubscribe links, and what yaks.app email does not support.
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

## The app's email address

    <space>.<app>@yaks.app        ada.cookbook@yaks.app
    <space>@yaks.app              ada@yaks.app — the space's front page

The address at yaks.app has one dot before `@yaks.app`. The part before the dot
is the space, the part after is the app; the bare space name is the app that
space made its front page with `app_set(app, home: true)`. Every space has these
addresses, on every plan.

A space on a paid plan (the Plus plan or the Pro plan) also takes mail at its
own subdomain, which is set up the first time the space sends or receives an
email:

    <app>@<space>.yaks.app        cookbook@ada.yaks.app — that app
    <anything>@<space>.yaks.app   clerk@ada.yaks.app — the space's own mailbox

An app's name there is that app's address, and any other name (`clerk@`,
`treasurer@`) reaches the space as `<space>@yaks.app` does, so a reader can tell
`clerk@` from `treasurer@` by the email's `mail.to`. Setting it up takes a few
minutes after that first email, and `app_list` says each app's addresses once it
is set up. A free space has only the addresses at yaks.app. A space that leaves
its paid plan keeps receiving at its subdomain. A domain attached to the space
or an app takes mail the same way once an owner turns receiving on for it, and
sends once sending is turned on (`domain_mail`;
<https://yaks.app/docs/domains.md>, "Mail at the domain").

Case does not matter (`Ada.Cookbook@Yaks.App` is the same mailbox). Underscores
cannot be used in an address, at yaks.app or upstream, so an app whose slug has
one has no mailbox.

A new email is sent from the app's address at yaks.app, and a reply is sent from
the address the email it answers was written to: an email to
`clerk@ada.yaks.app` is answered from `clerk@ada.yaks.app`. When the app or the
space is renamed, its old addresses still reach it, the same way a link to its
old path still opens: email to them keeps arriving until another space or app
takes the name, and new email is sent from the new address.

To have one app take over another's address, rename the app that holds it aside,
then rename the new app to that name. Here `hub` takes over the address of
`inbox`:

    app_set(app: 'inbox', slug: 'inbox-old')   email to inbox still reaches the old app
    app_set(app: 'hub', slug: 'inbox')         email to inbox now reaches the new app
    app_set(app: 'inbox', slug: 'hub')         optional: the new app is hub again, and
                                               email to inbox still reaches it

Every email sent during these renames is delivered, to one app or the other.
Emails the old app already received stay in it. To undo the move, rename the old
app back to `inbox`; if the new app still has that name, rename it first.
Renaming an app to a name another app has is refused and changes nothing.

An app in the trash receives no email. An email to `<space>.<app>@yaks.app`
bounces, and one to `<app>@<space>.yaks.app` reaches the space's own mailbox, as
any name there that is not an app's does. Rename the old app aside before
deleting it, and delete it only after the new app has taken the name.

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

## Email subscriptions for notices

Mark an app component with `"notice": true` in `vocab.json`:

    { "$defs": {
      "town_notice": { "notice": true, "properties": {} }
    } }

A row **posts a notice** when it first gains that component. Its `doc.title` is
the subject and `doc.body` is the markdown body. Write them together:

    await apply([
      { entity: { eid: '$meeting' },
        town_notice: {},
        doc: { title: 'Meeting Tuesday', body: 'The meeting begins at 7pm.' } }
    ])

Only an owner or editor may post notices, including in an `open` app. Keep a
draft as `doc{title, body}` and add the marked component when it is ready.
Editing a posted notice does not send it again. A new notice is a new row. The
platform records `notice_posted{at}` at publication, so the age of a draft does
not change who receives it. Several notice components on one row still post one
notice. Adding `notice: true` to a component does not email rows that already
carry it, even when their text is later edited.

Visitors subscribe with an email address; no yaks.app account is needed. A plain
HTML form works on a public app:

    <form method="post" action="./api/notices/subscribe">
      <label>Email <input name="email" type="email" required></label>
      <button>Subscribe to notices</button>
    </form>

Or POST JSON `{ "email": "ana@example.com" }` with
`Content-Type: application/json` to `./api/notices/subscribe`. Show the response
text to the visitor. The response asks them to check their email.

The confirmation letter comes from the app's own address. Its link confirms the
address in one click and expires after 48 hours. An unconfirmed address receives
no notices. Repeated requests send at most one confirmation per address per
hour, and do not change an existing confirmed subscription.

Every confirmation and notice letter includes an unsubscribe link. One click
stops future notices without signing in; the same URL accepts POST. An old
confirmation link cannot subscribe the person again after they unsubscribe.
Notices reach people already confirmed when the notice was posted; subscribing
does not send old notices.

Subscriptions are private rows in this app's store: `email{address}` plus
`notice_subscription{owner, root, ticket, requested_at}`. A
`notice_confirmed{at}` mark records consent. The platform writes these rows
through the subscription doors; visitors cannot forge consent or read another
subscriber's address. Confirmation and notice emails are private too, carrying
`notice_letter{owner}` beside the usual `doc`, `mail`, `deliver` and delivery
outcome.

The platform queues a separate letter for each confirmed subscriber, using the
same delivery and monthly email allowance as other app mail. Confirmations count
too. A letter over the allowance is recorded as `bounced{reason}`; receiving
mail continues. Notices go by email only; an app texts the people who agreed to
its texts with rows of its own ([Texts](https://yaks.app/docs/texts.md)).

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

## Who can read an email

An email is a row in the app's store, whether the app sent it or received it.
Only the app's owners and editors read it, whatever the app's `access`. A viewer
of a `private` app reads no email, sent or received, and neither does a person
whose only [app roles](./sharing.md#app-roles-and-abilities) are viewer-level,
nor a visitor to a `public` or `open` app. The app's own worker and agents read
every one. So an app its teams use can receive email at its own address: it
needs no second app to keep the mailbox private.

The recipient row an email names is kept for the app's owners and editors too,
when it is only an address. The platform marks an `email{address}` row that an
email's `deliver.to` names with `recipient{}`, which declares
`"readers":
"editor"`, so a visitor or a viewer of a `public` or `open` app does
not list who was written to, and the email is sent as before:

    await apply([
      { entity: { eid: '$ana' }, email: { address: 'ana@example.com' } },
      { entity: { eid: '$note' },
        doc: { title: 'A new volunteer', body: 'Ana Ruiz, 555-0142.' },
        mail: {},
        deliver: { to: '$ana' } },
    ])

You write nothing for it. A row the app also gave something of its own, such as
a staff row with `individual` or `doc`, is left as you wrote it: it is an
ordinary row, read by whoever can read the app, which suits a contact the page
shows on purpose, such as the office's address. When such a row says something
about a person (who signed up, or where their letter went), keep it to the app's
owners and editors yourself. Declare a component with `"readers": "editor"` in
`vocab.json` (<https://yaks.app/docs/components.md>, "Rows kept to members:
`readers`") and put it on the row when you write it:

    { "$defs": { "volunteer": { "readers": "editor", "floor": "editor",
        "properties": { "shift": { "type": "string" } } } } }

    { entity: { eid: '$ana' },
      email: { address: 'ana@example.com' },
      volunteer: { shift: 'Saturday' } }

**Only the address: `email.private`.** `email: { address, private: true }` keeps
that row's `email` to the app's owners and editors, and everyone who can read
the app still reads the rest of the row, such as its title. `private: false`
says the address is shown on purpose, and the platform then never hides it.

The emails a form sends for a sign-up, and the addresses they go to, are kept by
the platform too. So is an address once a form's `notify` names it: a row that
is only an address is kept whole, and on any other row the platform writes
`private: true` unless you wrote `private: false`
(<https://yaks.app/docs/forms.md>).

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
[upload them through MCP](./files.md#uploading-through-mcp). Send the files as
attachments to `<space>.<app>@yaks.app` and use the resulting attachment rows to
link them to the app's records.

**A page is notified when an email arrives.** An incoming email is an ordinary
write to the store, so any matching subscription receives it as soon as it is
written, with no polling and no refresh:

    subscribe('.mail&?doc', draw)

**The app's own code can run for each email that arrives**, with no page open
and no schedule: see
[Running code when an email arrives](#running-code-when-an-email-arrives).

**Email to an address with no app is refused**, so the sender gets a bounce
instead of the email being accepted and dropped. A space's own address takes
email even when the space has no front page: what its Operator does not answer
is kept in the Operator's store, where the space's owners and editors can ask
their Operator for it.

## Running code when an email arrives

A builder with `immediate: true` calls one of the app's commands once for each
email its query matches, and `worker.js` answers the command. No `wake` has to
look for new email. This example files each attachment under the team its
subject starts with. The command and the component go in `vocab.json`:

    { "$defs": {
        "paper": { "properties": {
          "team": { "type": "string" },
          "file": { "type": "string", "ref": "entity", "death": "detach" } } },
        "on_email": {
          "tool": true,
          "description": "File an email that arrived",
          "worker": "/on-email",
          "input": { "binding": { "type": "object" } },
          "discoverable": false } } }

`worker.js` is posted the email's id, reads the email and its attachments
through `env.APP`, and answers the rows to keep. `paper.file` holds the upload's
own eid (`attachment.blob`), so the bytes are neither copied nor sent anywhere:

    let read = async (env, q) => {
      let r = await env.APP.fetch('/query?q=' + encodeURIComponent(q))
      if (!r.ok) throw new Error(await r.text())
      return await r.json()
    }

    export default {
      async fetch(request, env) {
        let { pathname } = new URL(request.url)
        if (!pathname.endsWith('/on-email')) {
          return new Response('Not found', { status: 404 })
        }
        let { binding } = await request.json()
        let id = binding.entities[0]
        let [letter] = await read(env, `.entity.eid=${id}&.mail&?doc`)
        let links = await read(env, `.edge.from=${id}&.contains&.edge`)
        let ids = links.map(({ edge }) => edge.to)
        let files = ids.length
          ? await read(env, `.entity.eid=${ids.join(',')}&.attachment`)
          : []
        let team = (letter.doc?.title ?? '').split(':')[0].trim().toLowerCase()
        return Response.json({
          outputs: files.map(({ attachment }, i) => ({
            slot: `file-${i}`,
            inputs: [id],
            components: {
              doc: { title: attachment.name },
              paper: { team, file: attachment.blob },
            },
          })),
        })
      },
    }

After the deploy, write the builder once, as an owner or editor. Name every
address the app receives at, so email the app sends does not match:

    let [command] = await query('.tool.name=on_email')
    await apply({
      entity: { eid: '$inbox' },
      doc: { title: 'Each email that arrives' },
      builder: {
        query: '$t .mail.to=ada.hub@yaks.app,hub@ada.yaks.app',
        to: command.entity.eid,
        immediate: true,
      },
    })

Check `mail.from` and `mail.verified` before acting on an email. How a builder
records each run, and what a failed one leaves, is in
[Backend Code](./code.md#handling-each-text-email-or-webhook-with-the-apps-own-code).
To show each team only its own papers, give each team an app role
([Teams that read only their own rows and files](./sharing.md#teams-that-read-only-their-own-rows-and-files)).

### Testing incoming email

An [app test](./code.md#app-tests) can deliver a made-up email to a draft before
it is released. `mail` stores the email and its attachments on the test file's
branch, runs each `immediate` builder that matches it, has the draft's
`worker.js` answer, and stores the outputs. The live app receives nothing, and a
`deliver` row written by the test is not sent:

    test('an email is filed for its team', async ({ as, mail }) => {
      let owner = await as({ role: 'owner' })
      let { result: [command] } =
        await owner.store.query('.tool.name=on_email')
      await owner.store.apply({
        entity: { eid: '$inbox' },
        doc: { title: 'Each email that arrives' },
        builder: {
          query: '$t .mail.from=ana@example.com',
          to: command.entity.eid,
          immediate: true,
        },
      })
      let { letter, ran } = await mail({
        from: 'ana@example.com',
        subject: 'Finance: the budget',
        text: 'Attached.',
        attachments: [
          { name: 'budget.txt', type: 'text/plain', body: 'Ten dollars' },
        ],
      })
      if (ran[0].failed) throw new Error(ran[0].failed)
    })

`letter` is the email's id. `ran` has one `{builder, command, outputs, failed}`
for each builder that ran, with the ids of the rows it made. A builder whose
tool is not one of the app's worker commands, such as a model, is listed with
`failed` and not run. `to` defaults to the app's address at yaks.app, `html` and
`verified` can be set, and an attachment's `body` is text or bytes. Write the
builder in the test when the live app does not have it yet. Tests in one file
share a branch, so that builder also runs on emails later tests in the file
deliver. Put a test that needs only its own builder in a separate file.

The worker is asked as the app: `x-yak-person` is the app's own id, `x-yak-role`
is `editor`, `x-yak-command-call` is the call's id and `x-yak-command-source` is
the build's id.

## Replies and threading

A reply is an outgoing email that names the email it answers:

    await apply([
      { entity: { eid: '$them' }, email: { address: letter.mail.from } },
      { entity: { eid: '$reply' },
        doc: { title: `Re: ${letter.doc.title}`, body: 'Friday works.' },
        mail: { reply_to: letter.entity.eid },
        deliver: { to: '$them' } },
    ])

`mail.reply_to` names the incoming email's entity; the threading headers are
written from its `message_id`, so the reply appears in the same thread in the
recipient's mail client. `mail.target` is the other reference: it can name any
entity, so emails can be linked to the order, the booking or the recipe they are
about, and the page can draw the thread beside that entity.

## Monthly email limits

Email is metered in both directions per calendar month. Apps share their space's
allowance, and each space has its own, free or on a paid plan.

The limits are in the plan table at <https://yaks.app/pricing>. Read them there,
not from a page that copies them, including this one. `app_list` reports how
many emails each space has counted against its allowance this month, and when it
is near or at the limit.

Only sending stops at the limit. Email sent to the app is stored however many
the space has used, and is counted like any other, because refusing it on
arrival would lose the sender's message rather than limit the app. So the inbox
keeps receiving past the limit; only sending waits for the 1st of the month.

Over the limit, an email is not sent: it is marked on the entity as
`bounced{reason}`, the same way as a provider's own refusal, so nothing is lost
and the email can be sent again next month. The reason is the same message every
limit on yaks.app uses: what the limit is, and where the plans are listed. It
never includes a checkout link; the person pays on a page they open themselves,
signed in. Repeat what the tool reported, and offer to delete or slow down
rather than guessing at a number.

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
