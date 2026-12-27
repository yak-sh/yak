# App stores and Durable Object limits

- **A store**: one Durable Object per app (`graph.ts`, moving to
  @yaks/durable-object's one object class and @yaks/platform's plugins,
  T-163669; a new store behavior is a plugin's facet), a graph composed from
  the packages: `appVocab(manifest)`, @yaks/durable-object's storage over
  @yaks/sqlite, `graph()`, `api()` and sockets. It owns no behavior of its own.
  Every object is hinted to eastern North America (@yaks/platform/hosted-children `STORES_AT`), and
  Cloudflare puts it near the Worker that first reaches it there, so one the
  kernel reaches first stands beside it (ORD, IAD), since the kernel makes every
  call a store answers. Elsewhere in the region costs each call more (EWR about
  12 ms, MIA about 25, T-149707). An object never moves, so a store far from it
  (`/api/relocate?where=<handle>&colo=IAD` says where one stands, reaching a new
  name first from the kernel) moves to a new object through relocate.ts:
  `?store=<handle>&prepare=<new>`, then `&to=<new>`, which hands every request
  on and names the new object in `app.store`. `yak admin relocate [--move]` does
  it for every far app, and answers each store's line.

## Inside a Durable Object

A store is SQLite inside a Durable Object, and the room is smaller than yak.sh.
A query that works on yak.sh can be refused in a store.

- **SQLite limits** (packages/durable-object/testing.ts `LIMITS`): 100 bound
  values, an expression 100 deep, a compound select of 5 arms. Only
  `transactionSync` makes a transaction.
- **No clock while code runs.** Time advances only across I/O, so a time budget
  reads 0 ms. Work is bounded by rows or batches (@yaks/store/mover). The same holds
  for traces: every SQL span reads 0 ms, so a stretch of synchronous work is
  timed by the I/O on either side of it.
- **A new object rarely shares an isolate with the last new one.** Six app
  stores made 20 s apart each found no earlier new store in its isolate
  (T-143307), so a cache kept in module scope did not serve one new store's
  first request. Prove a cache hits live before counting on it.
- **A sleeping object starts in a new isolate**, nearly always, and that isolate
  compiles the whole upload (8 MB, about 280 ms) before it answers: Cloudflare's
  own part is about 50 ms (T-151187, docs/kernel-startup.md). The legacy module
  registry stays because that compile is not billed CPU, and
  `new_module_registry`'s compile on import is: turning it on tripled the
  Worker's CPU (T-1180). So shrinking the upload is what cuts a wake. Start it
  beside what the request already waits on, with `WARM`
  (@yaks/store/starting `start`), which touches no storage, so a start nobody
  follows up leaves nothing behind: a birth's. A store that stands is sent
  `WAKE` (@yaks/store/starting `wake`), which brings it up as any request does
  (boot, release, owed writes) and answers nothing else, so the call behind it
  finds it booted. A page view wakes its app's store for the scripts that ask it
  next, from the edge too (page-cache.ts `shown`, front.ts through `Uses`), and
  the pages that send a person to a space's chat wake its Builder (build-door.ts
  `woken`). Both go through door.ts `ahead`. A Dashboard wakes its Builder
  before the directory says which space it is, from the colo's note of the space
  the person's last one reached (build-door.ts `foreseen`, `noting`).
- **Only the caller knows an answer has arrived.** The runtime sends an object's
  answer on in turns of its event loop, so work begun as the answer was read, or
  on a timer as the handler returned, held it (T-149700). Work nobody waits for
  runs where no answer is under way: the Builder marks its answers while its
  incarnation owes work (build-door.ts `OWED`), and its door wakes it once it
  has one.
- **No promise is kept where another request can reach it.** Cloudflare drops a
  wake one request gives another once the sleeper's request has ended
  (`handle_cross_request_promise_resolution`), so a promise, queue, lock, dedupe
  map or deferred kept at module scope, or on an object memoized there (a door,
  a client, a vault), hangs or fails every request that joins it: an app use
  receipt failed 2,342 times in a day (bug 4be33893d9), a directory write queue
  stalled every write behind one lost turn (T-3866). Module scope is shared by
  every request and every object in the isolate; a Durable Object's own fields
  are not, since it runs all its requests in one I/O context. Keep a value
  there, never a promise, with @yaks/fp: `sharing` keeps a read's answer and
  shares a read under way only within the request (@yaks/workerd/shared binds it to the
  invocation), `lazy` loads a module or client until one lands, `turns` and
  `locks` queue callers that each look at the queue on their own clock, and
  `waitFor` waits on a value another request sets. A promise made by hand is
  made by `resolvers`: a `new Promise` in code V8 has optimized carries no
  request tag (cloudflare/workerd#8228).
- **An isolate's first wake runs every path cold.** Its boot and first read cost
  a store 130-320 ms of CPU against a warm wake's 5-15 ms (T-148354): each
  function runs for the first time, and each per-isolate derivation (a
  vocabulary's words, its description rows) is made then. A bench in one process
  times warm code, so measure a first wake in a fresh process over a stored copy
  of the object (CPU profile with `deno run --cpu-prof`). Keep what the first
  request runs to what its answer needs: work nobody waits for (re-arming an
  owed alarm, `#start`) runs behind the answer.
- **An object's trace leaves out its CPU.** Its spans and
  `time_to_first_byte_ms` advance only across I/O, so a cold Builder whose
  handler span read 126 ms spent 279 ms of CPU, and its caller's fetch of it
  took 761 (T-148780). Time an object by its caller's fetch span (Workers
  observability, by `$metadata.traceId`) beside the invocation's `cpu_time_ms`.
  Everything run before a handler returns is the caller's to wait for, and so is
  the confirmation of every write made before it. So a read does only what its
  answer needs first: a schema is fitted once (a Store once a Worker version,
  graph.ts `#stood`; the Operator's store once a schema print, operator-store.ts
  `FITTED`), a migration that finished says so once (channel-move.ts
  `CHANNELED`), and the rest starts in a timer once the answer has returned
  (@yaks/operator/operator-incarnation `wake`). An object's clock stands still
  while its code runs and reads a timer's own deadline when it fires, so no time
  read inside an object shows how long its code ran (T-150377).
- **128 MB per isolate**, shared by every object in it (`HELD` in
  packages/embedding/held.ts caps vector copies at 48 MB; the vectors are
  `search-and-embeddings`). The kernel Worker has the same 128 MB, so a body
  that can be large is read as it arrives, never held whole: the drop door reads
  its form and zip as they stream (@yaks/blob/form, @yaks/blob/unzip) and pins each file as it
  comes out (tools.ts `pinning`).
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
  `pending` (graph.ts `#kept`, in the ceiling's `free`), answered 202 with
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
- **A boot is all or nothing.** It runs in one transaction. A schema that won't
  stand unwinds, and the store answers every request 503 with the reason
  (`graph.ts` `#stalled`), still keeping the writes it is sent (@yaks/api/log),
  until fixed code arrives as a new incarnation. A release whose words throw as
  the store selects it is no boot: the tracker hears it, the release before
  keeps serving, and the next deploy is selected (`#select`). So a shape change
  or a backfill has no place in boot. It goes to the store mover (@yaks/store/mover):
  from the alarm, once the store serves, a few dozen rows a batch with requests
  in between. A batch that fails unwinds and waits for the next incarnation
  while the store keeps serving the shape it holds. `admin_move` with rehearse
  true runs every rule in a transaction the store rolls back and says what it
  found. Moving rows people already have is `data-migration`'s ground.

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
