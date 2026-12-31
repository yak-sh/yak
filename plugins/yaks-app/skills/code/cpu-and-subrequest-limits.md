## CPU and subrequest limits

Each ordinary request is limited to **50ms of CPU time and 50 subrequests**. A
call to one of the app's declared commands (a `"worker"` route in `vocab.json`,
such as `"/tick"`) gets up to 5 seconds of CPU time for one bounded step, with
the same 50-subrequest limit. Its next step is another `wake`; the worker does
not keep running. The compatibility date the script is uploaded with is
`2025-05-08`, unless `wrangler.jsonc` sets `compatibility_date`.

50ms is CPU time, not wall-clock time, so time spent waiting on a fetch does not
count against it. A store read, an outside call, and building the response fit
well within it. A loop does not: a fetch per row of a list will reach the
subrequest limit, and parsing a large body repeatedly will reach the CPU limit.
If you need many rows, request them from the store in one query, which is one
subrequest however many rows it returns.
