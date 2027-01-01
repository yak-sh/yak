## App Tests

Use `app_test` to compile and run `*_test.ts` and `*_test.js` in the selected
app draft, or in the live files if no draft is selected. Set `draft: 'new'` to
select live files even when a draft is open. Use `app_files` with `op: 'list'`
and the same draft ID or `'new'` to find test paths, then pass `paths` to run
specific files. The files compile together once, then each runs in its own
isolate against its own temporary branch of the app store, four files at a time;
a file's tests run in order. If a file can't load, for example because it
imports a file the app doesn't have, the others still run and the answer names
that file and the import that stopped it. The branches are dropped afterward
(packages/release/app-tests.ts `runSuite`).

The tests in one file share its branch. A test sees the rows, emails, builders
and roles that earlier tests in the file wrote, so a builder one test adds also
runs on the next test's `mail`. Put tests that need a clean store in separate
files.

```ts ignore
Deno.test('cards have titles', async ({ store }) => {
  const { result } = await store.query('.card .limit=20')
  if (result.some((row) => !row.card.title)) {
    throw new Error('Missing card title')
  }
})
```

Use `test(name, callback)` or `Deno.test(name, callback)`. The callback receives
`store.query(line)` and `store.apply(bundles)` for the branch. Test helpers can
import other files in that app. The answer includes passes and failures by file
and test name. If you do not name paths and there are no test files in the
selected draft or live files, the answer says no tests ran. It does not mean the
app passed a suite. Tests kept only in a source repository run there, not in
`app_test`.

### Testing roles, the worker and incoming email

Beside `store`, the callback receives `as`, `mail` and `role`. They act on the
test file's branch, so a draft can be tried as each person it serves before it
is released. The people and emails are made up: none reaches the live app, and
nothing is sent (packages/release/app-test-draft.ts `trying`).

- `await as({ role: 'finance' })` is a made-up person holding that app role. Use
  `roles` for several, `'owner'`, `'editor'` or `'viewer'` for a built-in one,
  and `as()` for a signed-out stranger. The person has `eid`,
  `store.query(line)`, `store.apply(bundles)` and `fetch(path, init)`. A refused
  `store` call throws an error with the HTTP `status`.
- `person.fetch('hub/state')` asks the app's own `worker.js`, with the same
  `x-yak-person`, `x-yak-role` and `x-yak-roles` headers a released worker gets.
  Its `env.STORE` acts as that person and its `env.APP` as the app. A path under
  `api/` reaches `query`, `apply`, `who`, `me`, `vocab`, `vocab.json` and
  `blob`, uploads included. Other `api/` paths answer 501.
- `await role('finance', { level, abilities })` defines or replaces a role for
  this test and the ones after it in the file, with the arguments `role_set`
  takes. The live app's roles are already on the branch.
- `await mail({ from, subject, text, attachments })` delivers an email. See
  [Testing incoming email](../mail/running-code-when-an-email-arrives.md#testing-incoming-email).

The worker runs in the test's isolate, which has no network. Calls to other
services, connections and AI models fail there. Uploaded bytes are kept for the
run only.

### Tests on every deploy

Every `app_deploy` runs the release's tests. They compile and run beside the
release's own compile, on branches given the release's vocabulary, so a small
suite adds little to the deploy. The answer gives the passes, the failures, the
run's time and the SQL statements the tests had the store do. The release's
deploy row keeps the same figures as
`tested{passed, failed, ms,
statements, rows, skipped}`
(@yaks/release/app-test-run `testsLanded`).

What a failure does is the app's `tests` setting, set with `app_set`:

| `tests`            | A deploy whose tests fail                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `report` (default) | goes live. The failure is reported as an app error: `app_errors` lists it and the space's Operator is started. |
| `gate`             | does not go live. The answer lists the failures and the draft is unchanged.                                    |
| `rollback`         | goes live, then the version before it is put back (`app_rollback`) and the failure is reported.                |

Choose `gate` for an app holding people's photos, payments or anything else a
bad release could lose or show to the wrong person, such as a wedding photo
album. Choose `rollback` when visitors should keep the last good version while
the failure is fixed. Keep `report` when a quick release matters more than
holding one back.

`app_deploy` with `skip_gate: true` releases a hotfix without waiting on a gate
or a rollback. The tests still run and report, and the deploy row records
`skipped: true`.

Each test's SQL statement count is held to its best on a passing deploy
(`testing{best}` on the app). A test that runs more than twice its best, and at
least 20 more, is reported once as an app error, and its new count becomes its
best (packages/release/app-tests.ts `ratcheted`). Statements are counted because
they come out the same on every run of the same tests. Time inside an isolate
does not: its clock moves only between requests.
