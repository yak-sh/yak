## Time phrases

A time phrase names either a period of time or a moment. Against a period, the
operator chooses which end of it is compared:

    =   within it            .created.at=today
    >=  from its start       .created.at>=2026-01-01
    <=  until its end        .created.at<=yesterday
    >   after it ends        .created.at>last-week
    <   before it starts     .created.at<today

A moment (`now`, `1 hour ago`, `in 2 days`) is compared as itself:
`.created.at>1-hour-ago` is anything later than an hour ago, and
`.created.at<=1-hour-ago` anything no later. `=` with a moment means between it
and now, so `.created.at=1-hour-ago` is the last hour. A range runs from one
phrase to the other: `.created.at=yesterday..today`.

The phrases:

    now                       today  yesterday  tomorrow
    this|last|next minute|hour|day|week|month|year
    5 minutes ago             2 hours ago   3 days ago   (also 5m, 2h, 3d)
    in 2 days                 after 8h
    9am   9:30pm   14:00   noon   midnight   9am tomorrow
    2026-07-04                a whole day
    2026-07-25T09:00          a minute, UTC unless it names a zone; with
                              seconds, a second

Whitespace separates predicates, so join a phrase with `-` or `_`, or quote it:

    await readOnce('.doc&.created.at>=1-hour-ago')
    await readOnce('.doc&.created.at>="1 hour ago"')

A phrase is evaluated each time the query runs, so a saved filter with `today`
always means the current day. Weeks start Monday. Day boundaries are local time.
