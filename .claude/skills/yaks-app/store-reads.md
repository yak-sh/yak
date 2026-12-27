# Billed reads, scans and row profiles

- **Rows read are billed.** Installation keeps planner statistics through
  @yaks/sqlite's `analyzed`: Durable Objects permit optimize but refuse
  analysis_limit, so an analyze reads full indexes. Installation only owes
  tables in a durable receipt in the existing schema metadata, and the alarm
  analyzes them a table at a time (`#analyzing`, @yaks/sqlite `analyze`): a
  table that was empty and holds rows, a populated table or index lacking
  statistics after a schema change, every populated table at tenfold growth in
  stored bytes (not row density). One whole-file analyze in the request that
  found a deploy cost the directory 200,000 rows and 2.7 s (T-65622). Complete
  existing statistics are adopted once. Remember empty tables and use plain
  `count(*)` with comparison in JavaScript: workerd bills zero rows while empty;
  `LIMIT 1` and SQL comparisons still bill a row. Optimize alone repeats
  empty-table analysis, scanning stat1 and stat4 while its outer cursor omits
  that work. Prove reopened installs with the kernel's row counters and check
  per-store analytics after the next deploy; a JS incarnation restart alone need
  not reopen SQLite. Measure costs on a throwaway copy; a person's store is no
  benchmark fixture.
- **A scan is a bug the moment it runs.** Every object's driver counts its
  statements (@yaks/durable-object `bounded`, wired for every class in
  defects-runtime.ts `instrument` and in the tracker's constructor). One
  statement that reads 100,000 rows or more and a hundred times what it returned
  files a `Scan` bug, one for each statement shape, tagged with the shape and
  the object. An object past 50 million rows read or 100,000 written in a minute
  (200 million and 500,000 in an hour) files a `Runaway` bug for that object
  and its costliest statement, with its costliest shapes. Cloudflare has no spend cap and its budget alerts
  arrive a day late, so these are how a cost is seen. No statement's condition
  goes without an index (the owner, verbatim: "no scanning tables. and no
  scanning _all_ tables"): the fix for a `Scan` bug is an index or a different
  read, never a higher threshold.
- **A runaway object stops until its window ends.** Every yaks.app object
  refuses past a window (`instrument`), so a miss costs at most its window's
  rows. A stopped Store answers a read 429 with `retry-after` and
  `{error: 'Stopped', message, retry}`, and keeps a person's write in its log as
  `pending` (@yaks/store/write-doors, in the ceiling's `free`), answered 202 with
  `retry-after`; its alarm, armed for the window's end, replays it. Past its
  written rows only, it still reads. Its alarm, `tick`, effects, embedding,
  moves, lexicon and statistics wait for the window's end and mark nothing
  failed: `defect` hears no `Stopped`, a boot that meets one runs again
  (`#failed`), an effect that meets one runs again as the same attempt
  (@yaks/effects `deferral`), and the pool writes how a run ended inside the
  ceiling's `free` (@yaks/effects `PoolOpts.free`), so a run that finished never
  runs again. A Builder answers 429 the same way and its alarm comes back then.
  The directory is spared (`#start`): every door reads it. A relocation runs on
  `freely` drivers: it never stops half way, nor leaves either end stopped. A
  page's outbox and socket wait as long as `retry-after` says (client.js). The
  tracker's objects refuse too: a report that meets a stop goes back on
  `yak-errors` delayed until the window ends, a new message that spends no
  delivery (workers/tracker/README.md). A stop thrown across a stub arrives without its
  class, so a caller asks @yaks/durable-object `stopped`, never
  `instanceof Stopped`.
- Row profiles (packages/durable-object/profile.ts) count SQL statements, not
  invocation events, and their labels follow asynchronous work, timers from a
  socket close included: a repeated `ws close` bucket can be a pending save
  retry (packages/api/save.ts) rather than repeated close callbacks. In a save
  query, an entity waiting on time and one missing its non-time eligibility look
  alike; only the former owns a clock retry.
  The directory logs its own with a label that reads `yak` followed by `store rows`, first as it wakes and then
  one a minute or 20,000 rows: rows by route and, under each, its costliest
  statements. Read those lines in
  Workers Logs to name what the directory reads.
