## When a wake fires

When a wake is due and has not ended through `until_done`, the app's store
writes two things on that row in one transaction:

- **`fired: { at }`**: the instant it fired.
- **`wake.at`**: moved on to the next occurrence, or cleared when there is no
  next one.

So a one-shot wake fires once and leaves `wake.at` empty; a recurring wake fires
and is immediately due again at its next occurrence. `fired` is the component
that records that the wake has fired, and it is what your rules match on.

Nothing polls. The store asks the platform to wake it at the earliest time any
of its wakes is due, so an app with no schedules costs nothing and an app with
one is woken only for that one. An app with no activity for a week still fires:
the schedule is a stored row, not a timer that something has to keep running.
Occurrences missed while nothing was running are combined into one firing, which
then moves `wake.at` past the current time: a daily sweep that missed four
occurrences runs once, not four times in a row.
