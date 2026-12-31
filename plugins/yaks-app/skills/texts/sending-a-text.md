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
([Sending later](../mail/delivery-status-delivered-and-bounced.md#sending-later-deliverto-at)).
Consent is checked when it goes, so someone who replies STOP in the meantime is
not texted.
