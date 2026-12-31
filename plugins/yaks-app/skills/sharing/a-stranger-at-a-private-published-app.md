## A stranger at a private published app

Publishing a private app lets anyone try it without seeing its data. A stranger
who opens it, signed in or not, is served the app with its sample, and their
first change gives them a copy of their own, which signing up and installing
keeps.

**The sample.** `app_publish` makes a store that holds the published version's
seed (`seed.json`, `seed.yml` or `seed/`) and nothing else; the app's own store
is never read for it. A stranger reads the sample as a viewer, and is served the
published version, not a later deploy that has not been published. Publishing
again with the same `vocab.json` and seed keeps the sample; a changed one
replaces it, and people who already have a store of their own keep theirs.

**Their own store.** A stranger's first accepted `apply` copies the sample into
a store of their own and applies the write there. A refusal of the first batch
or a `?check=1` dry run does not create a store. An NDJSON import can create a
store when its first batch is accepted, even if a later batch is refused. The
first write's answer carries `x-yak-moved`, and the page's client opens its
socket again on the new store, so nothing on the page has to change. A write the
app's worker makes for them through `env.APP` or `env.STORE` (`api/apply`) gives
them their store the same way, and the worker reads and writes it from then on.
The worker's answer carries `x-yak-moved` too, and the page's client hears it on
any request the page made, so a page already open watches the new store at once.
The sample itself is never written. The store is reached by that browser alone:
no member of the app, no other visitor, and not the same person in another
browser. The visitor is its editor, and the seed rows are theirs to change. A
signed-out visitor can write components with `"floor": "person"` in their copy.
These writes identify the browser, not a signed-in person. Their uploads are
kept apart from the app's. They still cannot write `deliver` (send email),
`using` or `builder` (ask the space's models, unless the app's `vocab.json` says
`"models": "open"`).

**The bar.** Every page served to a stranger wears a one-line bar: "Try it. This
copy is yours, so nobody else sees what you change, and it is kept for 90 days.
Another browser, or clearing this one, starts over." Its button says "Sign up to
keep it" (signed out) or "Keep it" (signed in), and leads to
`https://yaks.app/install?name=<name>`. `me()` returns `visit: {kept}` to a
stranger and `visit: null` to anyone else, so a page can word its own prompts
(<https://yaks.app/docs/store.md>).

**Keeping it.** The install page says what they made in this browser comes with
it, and installs with **`app_install(name, visit: true)`**: the new app takes
over that store, rows and uploads, instead of starting from the seed. It works
only in the browser that made the store, signed in to the account that claimed
the visit. Asking again from that browser and account returns the app it already
became. An install without `visit: true` starts from the seed. The free plan's
five apps still apply: past them, the install is refused before anything is
written, and the store waits. Once installed, opening the published app in that
browser goes to their own app. Rows written before signing up have their
`created.by` filled in when they sign in.

**Limits.** The platform pays for a visitor's store until it is installed, so a
first write from one network address makes at most 10 stores per minute, and an
app's strangers hold at most 10,000 stores nobody has installed. Past either,
the write is refused 429 with `sign_up` and a `signIn` address. A store nobody
claimed is reached only by its browser's cookie, which ends after 90 days
without use; the store itself has no automatic erasure. A store someone claimed
by signing in but never installed is erased when their account is erased, and
erasing the app erases every visitor's store with it.

**Turning it off.** `app_publish(app, demo: false)` keeps no sample, and
strangers get the sign-in page, as at an unpublished private app. So do an app
whose sample could not be made (the answer says so, and publishing again
retries), `app_unpublish`, and an app made `public` or `open`, which is one
store everyone shares. An app made `private` after it was published gets its
sample at its next `app_publish`. Someone with an invitation waiting is still
told to accept it.
