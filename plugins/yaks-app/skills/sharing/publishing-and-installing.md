## Publishing and installing

An app is a plugin. Once it is deployed, you can publish it, which offers that
version to every other space on yaks.app, and anyone can install a copy into
their own space.

**`app_publish(app, name?, about?, gallery?, demo?, price?, interval?, free?, space?)`**
— offer the version that is live now.

- The app must have been deployed. An app at v0 has no files for an installer to
  copy, so publishing it is refused.
- `name` is the platform-wide name others install it by. On a first publish it
  defaults to the app's own slug. On a republish it defaults to **the name the
  offer already has**, so a republish never renames silently. Passing an
  explicit `name` renames the offer, and the old name then resolves to nothing
  for everyone who was told to install it. The answer reports which of the three
  cases happened (first publish, republish, rename), because nothing else shows
  that a rename happened.
- A name taken by somebody else's app is refused, naming the app that holds it.
  Each name belongs to one app across the whole platform.
- `about` is the one-line description someone browsing reads. Leave it out on a
  republish and the previous one stays.
- `price` is what a copy costs, in dollars to the cent (`40`, `4.99`), paid
  once, or each month or year with `interval: 'month'` or `'year'`. Each space
  pays it before its copy is installed
  (<https://yaks.app/docs/selling.md#selling-copies-of-an-app>). Only a space on
  a paid plan (the Plus plan or the Pro plan) whose payment account is ready may
  set one, which `space_sell` connects (see the selling guide); otherwise the
  refusal names what is missing. A republish keeps the price unless it names
  another, and a new price reaches new buyers only. `free: true` takes the price
  off.
- Every published app has a page of its own at `https://yaks.app/apps/<name>`,
  which the answer names: its title, its `about`, the space it was made in, a
  link to open it, and a button to make your own copy. It is the address to send
  someone who should see the app and get one. It is kept out of search engines
  until the app is listed on the gallery, and it is gone once the app is
  unpublished.
- Only the **space owner** may publish. Publishing gives the code to anyone, so
  an editor cannot do it.
- **A later `app_deploy` does not change the offer.** The offer stays pinned to
  the version you published, so installers keep getting that code until you
  `app_publish` again. This is deliberate, so that an editor's deploy cannot
  change what the whole platform installs, and a deploy that leaves the offer on
  an older version says so in its answer. `app_versions` marks which version is
  `(live)` and which is `(offered)`.

**`app_unpublish(app, space?)`** — withdraw the offer. The app is unchanged,
every installed copy is unchanged and keeps working, and the name becomes
available again. Refused if the app was not published.

**`app_published(words?, name?)`** — lists published apps and skills, one line
each; `words` keeps the listings whose text holds all of them:

    - tally v1 — Tally: Count the votes (from yourname/tally, installs as
      tally, published 2026-08-14; Reviewed by yaks.app on 2026-08-15;
      Installed by 3 other spaces)

Read it before you build something somebody may already have made.

**`app_install(name, as?, message?, space?, version?, visit?)`** — install a
copy of a published app. `message` is the copy's first release note, the
publisher's own by default; `visit` is under "A stranger at a private published
app" below.

- `name` is the published name from `app_published`.
- A priced app is paid for first. Where the space has no current purchase of it,
  nothing is installed and the answer is a link for the person to buy it. The
  copy is installed when they come back from paying.
- The copy is of the published release. An app of yaks.app's demo space, whose
  releases are the steps of a demo on the home page, can be copied as an earlier
  release with `version`; stepping into a demo's step there does this.
- The copy runs the `@yaks/*` and npm packages that release was compiled with,
  so a change to them since does not break it. `app_update` takes the packages
  of the version it moves to, and your own deploy of the copy takes today's. A
  release published before yaks.app kept them is compiled with today's.
- The copy's address is the first of these that applies: `as` if you passed it;
  else the source app's own slug, if nothing in the space holds that address;
  else the published name, adding `-2`, `-3`, and so on until free. The source's
  slug is preferred because an app is written for its own address, and a copy at
  the same address is easier to reason about. (A page written relatively works
  either way; the platform gives every page a `<base href>` pointing at its own
  folder under the app's address.)
- An explicit `as` held by a live app is refused. Trashed apps free their
  addresses, and a former address stops redirecting when another app takes it.
  The default skips addresses held by live apps.
- An installed app counts against the space's app ceiling like any other (the
  free tier allows five, the Plus and Pro plans have no limit, and trashed apps
  do not count).
- The copy keeps the published app's `access` setting, so an app built for
  anyone to vote on still accepts votes. `app_set` changes it afterwards.
- The copy is not made the front page: `<space>.yaks.app/` lists the space's
  apps until somebody sets which app opens there (`app_set(app, home: true)`).
- The install is credited to the space that published the app: `app_stats` there
  says how many other spaces installed a copy. A space counts once, however many
  copies it installs, and still counts after deleting them. A skill's installs
  are counted the same way, and `app_published(name)` says them.
- The install finishes by releasing the copy: its `vocab.json` is installed in
  its own store, its commands are listed under its own slug, and its `worker.js`
  is uploaded as its own script. So the answer includes the deploy's lines
  (components, tools, worker) under the install's.

The answer names the address, the file count, and the pinned version:

    installed tally v1 as ann/tally: https://ann.yaks.app/tally/ — 2 files,
    its own store and its own data, pinned to that version (app_update
    moves it)

**`app_update(app, space?)`** — update an installed copy to the version its
publisher offers now. See "Updating an installed copy" below.
