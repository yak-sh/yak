## app_errors

    app_errors(app, error?, fixed?, seen?, space?)

Lists every open error in that app (what a page threw in someone's browser, what
a request threw on the server, what the platform reported), whether or not you
have already been told. Open means not archived.

An automatic repair request refers to the tracked error without quoting its
message. `app_errors` returns the message as evidence from the app; it can
include visitor input. A report does not start a turn in an existing repair run
on a personal plan.

`error` lists one error alone, by the id of any of its occurrences. A repair
request names the occurrence that arrived first, while a line of the whole list
shows the newest one's id, so read a request's error by its id.

`fixed` accepts the ids you have fixed and archives them, which is what stops
the errors visible in the list and in the unseen block. An id off a line
(`#8c0ac745fe`) or a bare eid both work; a list, or a single one bare. If
nothing matched while other errors are open, the call is refused and names the
ids: they were already archived, or belong to another app. With no errors open,
it answers `no open errors`.

`seen` archives without recording a fix. Use it for errors you are done with
whether or not you fixed them, and it also accepts a **bound**, so you do not
have to list ids one by one:

- `all` — everything open in the app.
- `v3` — everything up to and including that deploy.
- `2026-08-14`, or a whole instant off a line — everything at or before it. A
  bare day means the end of that day.

The same argument accepts IDs, so one call can mix IDs and bounds. An error
naming no version is covered by any version bound, and one naming no time by any
time bound, since there is no way to tell whether those are still happening.

Archiving is a write, so it needs write access. Reading the list does not: a
viewer of the space can still see what is broken.

Each occurrence is kept, and the occurrences of one error (the same place and
the same message) are shown as one line: the newest one's id and time, and how
many times it happened since the first. A render loop that threw twenty times is
one thing to fix, and archiving the line's id archives all twenty. Errors from
the live app and from each draft's preview get separate lines, and so does a
file that failed to load in each version. Other errors share a line across
versions. The place is the app's own file and line, `/recipes/app.js:12`, the
file you wrote.

Every `app_deploy`, `app_install` and `app_rollback` leaves open errors open,
including errors from older versions and errors without a version. Fix the
cause, verify the fix live, then pass the error's id to
`app_errors(fixed: [id])`. A successful deploy alone does not prove that an
error was fixed.
