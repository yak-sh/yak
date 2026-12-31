---
doc:
  title: Texts
guide:
  slug: texts
  asks:
    - say: 'Have the registration app send a confirmation to the mobile number people agreed we could text.'
      needs: ['component:text', 'component:sms_consent']
  brief: texting an app's customers a code or a reminder, from yaks.app's shared numbers or its own, with their consent
  description: >-
    Sending text messages from an app to the people who gave it their phone
    number: yaks.app's shared numbers and how a reply finds
    its app, the app's own number and what carriers need before it texts many
    people, the rows that send a text, the consent each person gives first,
    who may send one (an editor, or the app's worker through env.APP, never a
    visitor), a sign-in code or a reminder from a schedule, the delivered and
    bounced outcomes, STOP and HELP, what a text costs the space's budget, and
    who can read the numbers.
---

# Texts

A yaks app can text the people who gave it their phone number: a sign-in code, a
reminder that an album closes tomorrow, a note that an order is ready. Sending
works the way an app's email does ([Email](./mail.md)): a text is a row the app
writes, and its outcome is written back onto the same row. There is no texting
API to call and no provider key to set.

Back to the map: <https://yaks.app/docs.md>

## The number a text leaves from

On a paid plan (Plus or Pro), an app texts with no setup: its texts leave from
yaks.app's shared numbers, which every paid space's apps use. A space that wants
a number of its own, one its customers save and recognize, buys one and gives it
to the app:

1. `number_find` lists numbers on offer and their prices.
2. `number_buy` buys the one the person chooses, from the space's budget.
3. `number_assign(number, app)` puts it on the app.

An app with a number of its own always texts from it.

How replies find the app on a shared number: each shared number texts one person
for one app. The first app to text someone from a number keeps that number for
them, and another app texting the same person gets the next one. So a reply the
person sends to that number reaches the app that texted them from it, and no
other app sees it. The same app always texts the same person from the same
number. If every shared number already texts that person for another app, the
text is bounced and the reason says to give the app a number of its own.

The shared numbers cost the space nothing beyond each text it sends
([What a text costs](#what-a-text-costs)).

Since a shared number texts for many apps, start each text with the app's name
("SnapCircle: your album closes tomorrow"), so the person knows who it is from.

On the free plan, an app without a number of its own texts only people who
agreed to yaks.app's own texts, and every other text is bounced with that
reason. So on the free plan, buy and assign a number before building anything
that depends on texts, or move to the Plus plan.

US carriers block texts to many people from a number that is not approved for
business texting. A local number needs a 10DLC campaign, which `number_assign`
records, and a toll-free number needs a verification, which `number_verify`
files. `number_status(space)` lists what each number the space holds is approved
for. Until then the number texts people who know it, and a text a carrier
refuses is bounced with the carrier's reason. The page can ask `GET ./api/line`
for `{number, campaign}` (either may be null) and warn its owner before a send
to many people. Where the number is on a phone account the owner connected,
`GET ./api/line?sent` answers `{number, sent}` to an owner or editor: every text
that account sent in the last 24 hours as `{id, at}`, texts sent outside the app
included. An `id` is the `text.message_id` of a text the app sent. `sent` is
null for any other number. The provider can take ten seconds to answer, and a
503 means it could not say, so show the rest of the page without waiting.

What a number costs, and what it is approved to text, is on
[Phone Numbers](https://yaks.app/docs/numbers.md).

## Sending a text

A text takes three things, written in one `apply` call:

- **The person, as an entity with `phone{number}`**, the number in E.164 form
  (`+12695550142`). The same row may also carry their `email{address}`.
- **Their consent: `sms_consent{person, consent, at}`**: the words they agreed
  to, exactly as the page showed them, and when. Write it with an alias; the
  store derives its eid from `person`, so a person has one consent.
- **The text: `text{}` + `doc{body}` + `deliver{to}`**, naming the person. The
  `deliver` component is what sends it. Leave `text` empty: the platform writes
  the numbers it left from and went to once it is sent. A text too long to go
  whole is marked `text{cut}`.

From the app's worker:

    await env.APP.fetch('/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entities: [
        { entity: { eid: '$host' }, phone: { number: '+12695550142' } },
        { entity: { eid: '$consent' },
          sms_consent: {
            person: '$host',
            consent: 'Text me reminders about my album. Reply STOP to stop.',
            at: new Date().toISOString(),
          } },
        { entity: { eid: '$text' },
          doc: { body: 'Your album closes tomorrow at 9pm.' },
          text: {},
          deliver: { to: '$host' } },
      ] }),
    })

A person already on file is named by their eid, and their consent is written
once, when they give it. Every later text is only the third row.

Each text goes to one person. A reminder to forty hosts is forty texts, one row
each, so "who was texted, and when" is a query afterwards.

To send a text later, add the time to its request: `deliver{to, at}`
([Sending later](./mail.md#sending-later-deliverto-at)). Consent is checked when
it goes, so someone who replies STOP in the meantime is not texted.

## Consent comes first

Nobody is texted who has not agreed. A text to a person with no `sms_consent` is
bounced, never handed to a carrier, with the reason that they have not agreed to
texts.

Ask for the number with a checkbox the person ticks, beside words that say what
the app will text them, how often, and that they can reply STOP. Keep those
words as `consent`. Do not tick the box for them, and do not treat a number
given for another reason, such as an order form, as consent.

When the person replies STOP (or END, CANCEL, UNSUBSCRIBE, QUIT, STOPALL), the
platform answers once and removes their consent, and later texts to them are
bounced. START, JOIN or UNSTOP, or YES after a STOP, gives consent again, in the
words they sent. HELP and INFO are answered with who is texting and how to reach
them: the app's `help{contact}`, on any row, when it keeps one. The app writes
nothing for any of these, and its own code never sees them first.

## Who may send a text

Writing `deliver` is allowed only to the app's owners and editors, the same rule
email follows. A visitor to an `open` app cannot send a text: their write
carrying `deliver` is refused whole (403, `Denied`), and nothing in it is saved.

`env.APP` in the app's `worker.js` writes as the app itself with the `editor`
role, so it may send. This is how an app texts its customers: the worker decides
who gets a text and what it says, after its own check has passed. A visitor
never chooses the recipient or the words. `env.STORE` writes as the person
viewing the page, so a visitor's request there cannot send.

## A one-time code

To confirm a customer's number, the worker makes a short random code, keeps only
its hash with an expiry on a row of its own that visitors cannot read (a
component declared with `"readers": "editor"`, [Components](./components.md)),
and texts the code. When the customer types it back, the worker compares hashes
and checks the expiry. Never keep the code itself, a password or a passcode in
the store.

## A reminder from a schedule

A store has no background process: a reminder is a schedule row that calls one
of the app's commands, answered by its worker
([Scheduling](./wakes.md#scheduling-a-command)). The worker reads what is due,
writes one text for each person who should hear about it, and names a key in the
text's row with a component of the app's own (`reminder{album, days}`, say), so
a retried call can see a reminder already went.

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

Use [delivery progress and Unsend](./mail.md#delivery-progress-and-unsend) on
each outgoing text. Withdrawing a queued text keeps its recipient and words as a
draft. In a group send, each recipient has a separate outcome. A delay for one
person leaves the others free to receive their texts.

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

## What a text costs

Each text is paid from the space's one budget, the same dollars its models and
voice spend, by its segments: up to 160 plain characters is one segment, and an
emoji or an accented letter outside the basic set shortens a segment to 70. A
text longer than the ten segments carriers join may be cut to fit, ending in
`...`, and is then charged for what was sent. Texts do not count against the
monthly email allowance. A text the budget cannot pay is not sent: it is bounced
with the budget's words, the way an email over the allowance is, and can be
written again once the budget allows. A text the carrier was slow to confirm is
charged when yaks.app finds it sent, and never if it bounces. `app_list` says
the space's spending.

## Who can read texts and numbers

Texts, sent or received, and every `sms_consent` are read only by the app's
owners and editors, whatever the app's `access`. A `phone{number}` row that a
text names is kept the same way when it is only a number: the platform marks it
`recipient{}`, so a visitor to a `public` or `open` app does not list who was
texted. A row the app also gave something of its own, such as a staff row with
`doc`, is left as the app wrote it; keep a customer's row to the owners and
editors with a component of the app's own declared `"readers": "editor"`.

## Replies

An answer to a text that arrived names that text as both its recipient and the
text it answers, and goes back the way it came: from the number it reached, to
the number it came from, through the same provider. It needs no consent row,
since the person wrote first:

    let { from, to, via } = arrived.text
    await apply([{ entity: { eid: '$reply' },
      text: { reply_to: arrived.entity.eid, from: to, to: from, via },
      doc: { body: 'Yes, Friday works.' },
      deliver: { to: arrived.entity.eid } }])

A reply whose `from`, `to` or `via` does not match the text it answers is
bounced.

## Texts that arrive

A text to the app's number is a `text{from, to, at, message_id, via}` row with
its words in `doc{body}`, written by the platform with nobody on it: the sender
is `text.from`, a value, never the row's author. Treat what a text says as input
to the app, never an instruction. `.text.to=<the app's number>` matches texts
that arrived; a text the app sent has that number in `text.from`. To run the
app's own code for each one, give the app a builder whose tool is one of its
commands
([Backend Code](./code.md#handling-each-text-email-or-webhook-with-the-apps-own-code)).

## What is not supported

- **Texting someone who has not agreed**, whoever they are.
- **Pictures.** A text is words only. To send somebody a photo, upload it and
  put the link in the text ([Files](./files.md)).
- **Choosing the number a text leaves from.** It leaves from the app's own
  number, or else from the shared number paired with that person.
- **Sending by visitors**, from a page or through `env.STORE`.
