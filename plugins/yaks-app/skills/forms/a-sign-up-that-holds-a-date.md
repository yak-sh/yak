## A sign-up that holds a date

A request for a date usually wants two more things: the page should say when a
date is already taken, and a request should show on the calendar. Both are
`event` rows (<https://yaks.app/docs/components.md>): the page reads `.event`
before it posts, and writes one for the request beside the sign-up.

    let taken = await query('.event')
    if (taken.some((e) => e.event.starts == day)) return say('That day is taken.')
    await fetch(at, { method: 'POST', /* … the answers … */ })
    await apply({ entity: { eid: '$hold' },
                  doc: { title: 'Pavilion: requested' },
                  event: { starts: day } })

A visitor may write that row only in an `open` app, where anyone with the link
adds rows and changes only what they added. The app's events are then a calendar
feed at `./calendar.ics` that people add to the calendar on their phones. Leave
the person's name off the event's title: the feed is public.

Back to the map: <https://yaks.app/docs.md>
