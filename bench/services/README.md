# Weekly service rebuilds

Task Graph wake W-317 starts a fresh task on P-1 each Saturday at 09:00
America/Detroit. The first run was T-7271. The wake requests one agent session
per week. The examples run in process with local data and simulated providers,
so they need no hosted instance or paid API calls.

## Queue

Take the first remaining service. Move it into the results when complete.
Replenish the queue as it runs low, drawing from our services, owner-provided
yaks app source or well-known open-source projects. Keep private source and
customer data out of this repository.

1. Holdco public file sharing. Use `holdco/services/public-share/server.ts` and
   its tests for publication permissions, listings and Markdown.
2. CrayonBloom print API. Follow the quote, approval, review and checkout
   controllers in `coloring-book-maker/app/controllers/api/v1`.
3. Holdco inbound mail. Use `holdco/services/inbox-worker` and its tests for
   message ingestion, attachments and the inbox API.
4. Umami event collection. Use the `/api/send` route in `umami-software/umami`
   and its tests for sessions, bot filtering and events.

## Measure

1. Pin the service source and list its observable behavior. Rebuild it with the
   current toolkit. Exercise the public interface, including failures, retries
   and any scheduled work. Save this working version as **before**.
2. Count nonblank, non-comment production source lines in the service that
   implement reusable infrastructure. Include imports, configuration, transport,
   persistence mechanics, provider adapters and failure handling. Exclude
   product rules, domain vocabulary, copy, design, tests, generated and vendor
   files. Count mixed lines as infrastructure. Record the file ranges and
   exclusions so someone else can repeat the count.
3. For each missing capability, file one Task Graph task, implement it in the
   owning package and remove the redundant service code. Reuse existing
   capabilities first. Keep product decisions in the service.
4. Run the same cases, save **after**, and recount with the same classification
   and formatter. Append one row even if nothing changed. Keep both snapshots
   and the recount beside the service. Compare within each pair. Different
   services need different amounts of infrastructure.

## Results

| Date       | Service                                                  | Before | After | Lines removed | Reduction | Gaps closed            |
| ---------- | -------------------------------------------------------- | -----: | ----: | ------------: | --------: | ---------------------- |
| 2026-12-12 | [PrintBound waitlist](printbound/README.md)              |    203 |   170 |            33 |     16.3% | T-7272, T-7273, T-7275 |
| 2026-12-19 | [Jolly Wedding household RSVPs](jolly-wedding/README.md) |    222 |   192 |            30 |     13.5% | T-8271, T-8272         |
