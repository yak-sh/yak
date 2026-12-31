## Recurring wakes: `every`

`every` sets how a wake repeats, in one of three forms:

    30s   2m   90m   2h   1d   3d   1w        a duration, from the last one
    0 9 * * 1-5                               five cron fields
    @hourly  @daily  @weekly  @monthly        named schedules

A duration is counted from the `at` you gave: with `every: '1d'`, a wake first
due at 09:00 stays due at 09:00. A cron expression names calendar fields:
minute, hour, day of month, month and day of week, with wildcards, ranges, steps
and lists, and Sunday as 0 or 7.

A cron expression may end with a time zone, and that is the only place a time
zone is written:

    20 4 * * * America/Detroit
    @daily Asia/Kathmandu

Without one it is UTC. Daylight saving time is handled: a time that does not
exist in spring moves forward by the gap, and a time that occurs twice in autumn
fires at the first.

Writing `every` with no `at` starts it at its first occurrence, so
`wake: { every: '@daily' }` is a schedule that begins tomorrow rather than a row
that never fires.
