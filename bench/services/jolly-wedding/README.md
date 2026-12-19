# Jolly Wedding household RSVPs

The source is `jolly_wedding` revision
`c2d206ae8ff202bf33886a7f076c49df3ff30bc0`: the hosted worker in `yaks/`
(`worker.js`, `session.js`, `rsvp.js`, `legacy-form.js`) that replaced the Rails
`PagesController#login` and `#rsvp` nested-attributes form. Its
`test/worker_test.mjs` and `test/yaks_test.mjs` pass at that revision (12
tests). The rebuild reaches its Store through `@yaks/store` over an in-memory
graph and serves the public files through a stub binding. The live app, its
guests and its backups are untouched.

Run `deno task test bench/services/jolly-wedding` from the repository root. Both
snapshots pass the same 12 cases, ported from the original tests: email and
case-sensitive invite-link sign-in, forged, foreign and expired sessions,
private files, sign-out, household isolation on save, duplicate and foreign
guest ids, the cross-origin refusal, the legacy root login and nested Rails
form, and input errors without a write. The session helper's calls in
`worker_test.ts` changed with its interface; every assertion is the same.

| Infrastructure                        | Before | After | Shared capability                                                           |
| ------------------------------------- | -----: | ----: | --------------------------------------------------------------------------- |
| HTTP, routing, Store reads and writes |    174 |   173 | Existing: `@yaks/store`, `@yaks/store/request`, `@yaks/api/body`, `line`    |
| Signed household session cookie       |     31 |     6 | T-8271 issues, reads and ends a cookie session with `@yaks/secrets/session` |
| Rails nested form decoding            |     17 |    13 | T-8272 nests bracketed field names with `nested` in `@yaks/api/body`        |
| Total                                 |    222 |   192 | 30 removed                                                                  |

The rebuild already used the toolkit where the original hand-rolled it: the
Store client replaced raw `/query` and `/apply` fetches, `relative` and
`mounted` replaced the mount arithmetic, `line` replaced hand-encoded filters,
`submission` replaced form and JSON parsing, and `sha256` replaced the WebCrypto
digest. Against the original 375 lines of `yaks/*.js`, that is the larger part
of the difference; this table compares only the two rebuilds.

The domain is the reply rules in `rsvp.ts` (greeting, meals, validation and
patch shape), `vocab.json`, the public file list and the guest projection
(`publicGuest`). Error copy sits on mixed lines and counts as infrastructure.
Each pair selects the same responsibilities from the two Git trees of this
directory.

```sh
count_service_lines() {
  git show "$1:$2" | sed -n "$3" | grep -Ec '^[[:space:]]*[^/[:space:]]'
}
before=f520d146874fb85b737e0d19683a8bbf9bc19b66
after=33bbf3c9dd7ab6992dd66339585f004cf7abae50
count_service_lines "$before" worker.ts '1,18p;32,56p;76,$p'
count_service_lines "$after" worker.ts '1,18p;32,57p;77,$p'
count_service_lines "$before" session.ts '1,$p'
count_service_lines "$after" session.ts '1,$p'
count_service_lines "$before" legacy-form.ts '1,4p;13,$p'
count_service_lines "$after" legacy-form.ts '1,$p'
```

The session token is now signed for a label through `@yaks/secrets/signed`, so a
cookie issued by the live worker would not open in the rebuild. Deploying it
would sign each household out once.
