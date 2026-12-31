## app_versions

    app_versions(app, space?)

Lists the deploys, newest first, with when each went out, which files it
changed, and under it the `message` its deployer wrote of what it changed and
why. An app keeps every deploy; the list shows the newest **20**.

    yourname/recipes: 3 versions
    - v3 (live) 2026-08-14T10:01:00.000Z — changed index.html
      Sorts recipes by the date they were added, newest first, because the
      person kept scrolling to find this week's.
    - v2 2026-08-13T18:40:12.000Z — restored v1, changed index.html, style.css
    - v1 2026-08-13T09:12:44.000Z — 4 files

A version is a manifest — each path against the sha-256 of its bytes — not a
copy of the bytes, so a file unchanged across twenty deploys is stored once.
That is also how a deploy that puts earlier files back knows to report
`restored v1`: its files differ from the version directly below it, and match
some earlier version exactly.

Below the versions, each move of the live pointer is a line of its own, newest
first: `moved v3 → v2 2026-08-14T11:20:00.000Z by you`, from a deploy, an
install or an `app_rollback`, and who made it.

Read it when the person says the app used to work, so you name the version they
mean.
