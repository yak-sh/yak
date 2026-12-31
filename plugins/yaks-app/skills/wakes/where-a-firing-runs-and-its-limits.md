## Where a firing runs, and its limits

- **Inside the app's own store**, the same object a page writes through. A
  firing runs the rules and the declared commands, which write rows. The only
  way a firing calls your JavaScript is a command that declares
  `"worker": "/tick"` (see above): the platform POSTs the call's arguments to
  that route in your `worker.js`, within 5 seconds, and a worker that is missing
  or answers an error fails the call, recorded as a `failed` execution. Any
  other firing runs none of your JavaScript, and has no background `env` to use.
- **Using the app's own declarations**: the rules and the commands in its
  `vocab.json`, as the last deploy left them.
- **Within the Durable Object alarm's limits**, since a store's own clock is a
  Durable Object alarm. Cloudflare gives an alarm handler a maximum wall time of
  15 minutes, and the object 30 seconds of active CPU per invocation, raisable
  to five minutes (300,000 ms) on the Workers Paid plan
  (<https://developers.cloudflare.com/workers/platform/limits/>, read
  2026-09-19). The 50 ms an app's own worker gets per request (see
  <https://yaks.app/docs/code.md>) is a different limit, and not the one a
  firing uses.
- **At least once.** An alarm can be delivered twice; the firing is guarded on
  the wake's own `at`, so the second delivery finds the occurrence already
  handled. A scheduled call is derived from the schedule and the instant, so the
  same instant twice is the same call.
