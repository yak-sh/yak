## Cron Triggers and queues are not supported

An app's worker cannot ask for a Cron Trigger and cannot ask for a queue, and
`app_deploy` refuses a `wrangler.jsonc` (or `wrangler.json`) naming either.
There is no `scheduled()` to export: nothing forwards one, and a worker that has
one is never called on it. Both would be a second place where schedules are
stored, which you would then have to keep in sync with your data by hand. A wake
row is in the same store as the entity it is about: the same query reads it, the
same page edits it, and the same `store_restore` restores it. Put the schedule
on the entity it is about.
