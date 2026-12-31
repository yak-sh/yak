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
