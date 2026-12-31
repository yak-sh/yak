## The gallery

An approved private app from a space owned by yaks.app's staff gets a copy in
`yourname`, through `app_install`, which stays private and published. The
gallery's visit and install links use that copy, so each stranger reads its
sample and writes in a store of their own. The source's records are never
copied: the sample comes from the published version's seed, so give the app a
seed of fictional rows before listing it. Relisting updates the copy's code to
the source's published release and publishes it again.

Publishing makes an app installable. The gallery, <https://yaks.app/gallery>, is
a separate public page that shows apps people have made on yaks.app. Publishing
and listing are deliberately separate: an offer is between whoever made the app
and whoever goes looking for one, while a gallery listing is yaks.app showing
somebody's app on its own page.

**`app_publish(app, gallery: true)`**, or **`app_set(app, gallery: true)`**
later, asks for a published app to be listed. Do this only when the person has
said they want it shown: the listing puts their app, their name and their
address on a public page, so never assume it. The app must be published, since a
gallery entry that cannot be installed is of no use. It also needs a screenshot:
upload one through the app's `/api/blob` endpoint and pass its returned `eid` to
`app_set(app, screenshot: '<eid>')`. This takes effect without deploying the
app. An existing `og:image` in its `index.html` works too, though a chosen
screenshot takes precedence. A selected screenshot is public while its gallery
listing is live, including for a private app; its other files and data stay
private. The screenshot can be cleared with `app_set(app, screenshot: '')` after
withdrawing a listed app.

The app is not listed immediately. Unless it is one of yaks.app's own, an agent
first reviews its code: what it does with people's data and keys, whether it
works as it says, and anything that should not be shown under yaks.app's name.
Then the request sends a letter to yaks.app's owner with the app's title, its
address, the line its owner wrote about it, who made it, the code review's
verdict and findings, and two links for the answer. He reviews every request,
and nothing is listed until he approves it. A request stands until it is
answered or withdrawn: its links do not expire, and each week it waits it is
sent again to whoever reviews it.

The review covers the submitted published release, not an open draft or a newer
deployment that has not been published. Publishing a newer release of a
third-party app replaces its pending submission. The older submission can no
longer receive a verdict.

The platform admin reads the release with `app_files`, passing the `submission`
from the review letter. `gallery_code_review` takes that same `submission`, the
app as `space/app`, a `verdict` of `approve` or `reject`, and `findings`. Either
verdict sends the request to yaks.app's owner; neither verdict lists the app.

The platform admin can do two more things, and an agent does either only when
yaks.app's owner asks it to, recording him as the one who decided (`by`, his
address) and itself as the session (`via`):

- **`gallery_review(app: 'space/app', decision: 'approve', by, via, reason)`**
  answers a request. `decision: 'decline'` clears the request and leaves the app
  published.
- **`app_set(app, gallery: true, review: false, by, via)`**, or the same on
  `app_publish`, lists the app at once, skipping review: no request, no letter.
  It still needs a published app and a screenshot.

On the platform's own machine these are the admin_gallery tool with
`decision: 'code-review'` (and `verdict`, `findings`), `'approve'` (or
`'decline'`) and `'list'`, naming the account in `as`, and the last two with
`by` set to his address; the session is filled in from the calling agent.

The tool reports the listing's status, and so does the app's status pill on the
space's own page:

    not in the gallery
    waiting on us: it is not listed until we say yes, and a letter is on its
      way to the desk that decides
    listed in the gallery — https://yaks.app/gallery

**Removing a listing**: `app_set(app, gallery: false)` removes it immediately.
So does `app_unpublish`, because an app nobody can install is not listed. Both
clear the pending request as well as the listing, so listing the app again later
sends a new request to yaks.app.

**Deleting** the app also removes it from the gallery immediately, but in a
different way: the listing itself is not changed. A trashed app, and every app
in a trashed space, is simply not shown, and `app_restore` restores the listing
exactly as it was, without a new request.

**`gallery_search(words, limit?)`** searches the listings, matching your words
against each one's name and the line its maker wrote. It needs no account: it is
one of the few tools this connector answers when signed out. Each result
includes the `app_install` call that gives the person their own copy. Search it
before building something from scratch.

    - Tally — Count the votes
      https://yourname.yaks.app/tally/
      Reviewed by yaks.app on 2026-08-15; Installed by 3 other spaces
      app_install(name: 'tally')
