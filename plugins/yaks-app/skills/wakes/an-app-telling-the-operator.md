## An app telling the Operator

An app's own code can tell its space's Operator something: that a deadline is
three days off, that a form came in that needs someone. Its worker posts the
words to `./api/operator/tell`, through `env.APP`:

    let r = await env.APP.fetch('/operator/tell', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        say: 'Proposed minutes of the November 9 meeting are due Friday, Nov 20.',
        key: 'proposed-minutes|' + meeting.entity.eid,
      }),
    })
    let { request } = await r.json()

- **`say`** is what the Operator is told, up to 4,000 characters. It waits in
  each owner's conversation with the Operator, as information that reads
  `The app <slug> says: …`, and the Operator reads it on its next turn there and
  tells them when it matters. It posts no Update, alerts nobody, starts no
  Operator turn, reads no private context and spends no model budget. The app's
  words grant no permission to email someone, write rows or use an owner’s
  connections: an owner asks the Operator when they want it to act on a notice.
- **`key`** names what is told, up to 200 characters. The same key from the same
  app is one request however often it is told, so a schedule that runs again, or
  a retried call, tells the Operator once. Answered `202` with `{request}` the
  first time, and `200` with the same `request` after.
- **Only the app's own worker tells it.** A page's request, a visitor's or a
  member's, is refused `403 not_the_app`. A page that should tell the Operator
  asks a route of the worker, which decides. Words a page passes along for its
  reader are `operatorSend` ([Frontend Data](../store/SKILL.md)); the reader's
  own, as them, are the note in the corner of every page.

When to tell is the app's to decide, with the scheduling above. A command
declared `"worker": "/remind"` and a schedule row that calls it each weekday
morning:

    { "remind": { "tool": true, "discoverable": false, "worker": "/remind",
        "description": "Tell the Operator what falls due in three days" } }

    await apply({
      entity: { eid: '$reminders' },
      call: { to: remindCommand.entity.eid, args: {} },
      wake: { every: '0 9 * * 1-5 America/Detroit' },
    })

The worker's `/remind` route reads what is due, computes from the rows which
deadline is three days off, and tells the Operator about each, keyed by the
deadline, so nothing derived is stored and a deadline whose rows changed is told
as it now stands. Sending a notice costs no Operator turn; a text alert uses the
space's text budget and an email alert counts against its mail allowance.
