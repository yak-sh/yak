# PrintBound waitlist

The source is `bindery` revision `10aaf7cbe0b54f548a3f014687388b55d4b8bc40`, the
standalone marketing Worker in `web-worker/`. The rebuild takes an injected
graph in place of D1 and runs the HTTP and cron handlers in process. The
production site, subscribers and mail transport are untouched.

Run `deno task test bench/services/printbound` from the repository root. Both
snapshots pass the same 23 tests. They exercise JSON and native signup,
deduplication, bot and rate controls, attribution, both unsubscribe methods,
token rotation on rejoining, suppression, guide delivery under overlapping
ticks, retries, the seven-day delivery window and 30-day triage expiry. The
original accepted a streamed 2,087-byte JSON body containing multibyte text
because it checked string length. Both snapshots enforce the intended 2,048-byte
limit.

| Infrastructure                           | Before | After | Shared capability                                                       |
| ---------------------------------------- | -----: | ----: | ----------------------------------------------------------------------- |
| HTTP, privacy, validation and scheduling |    126 |   105 | T-7272 reads bounded JSON and native fields with `@yaks/api/body`       |
| Graph setup and concurrency              |     28 |    19 | T-7273 answers a lost write race with `guarded` in `@yaks/graph`        |
| Mail transport and delivery              |     49 |    46 | T-7275 carries a one-click unsubscribe URL through `@yaks/host/senders` |
| Total                                    |    203 |   170 | 33 removed                                                              |

The domain is the signup and consent model, recipient queries, campaign
attribution, branded pages and letter content. This excludes `vocab.json`,
`page.ts` and the corresponding blocks in the three files below. The graph count
includes the write preconditions. The mail count includes the delivery loop.
Each pair below selects the same responsibilities from the two Git trees of this
directory. Tree IDs survive a rebase.

```sh
count_service_lines() {
  git show "$1:$2" | sed -n "$3" | grep -Ec '^[[:space:]]*[^/[:space:]]'
}
before=8b5e08247a10c877a24e4b45c4f8a9fd08d17fe4
after=7f70d1b223aea39bc4fa87162cf416a8a2903c41
count_service_lines "$before" worker.ts '1,87p;89p;94,140p'
count_service_lines "$after" worker.ts '1,64p;66p;71,117p'
count_service_lines "$before" list.ts '1,9p;21,29p;46p;52p;67,70p;105,109p'
count_service_lines "$after" list.ts '1,9p;36p;42p;57,60p;95,99p'
count_service_lines "$before" mail.ts '1,10p;29,32p;48,54p;64,93p'
count_service_lines "$after" mail.ts '1,10p;43,49p;59,89p'
```
