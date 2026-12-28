# @yaks/gallery

Publishing an app for other spaces on yaks.app: listings, review, installs,
copies and their updates. `./vocab` and `./tools` are its facets: a host lends
them the caller's reach and the same work it lends the app tools.

- `app-publish-tool`: `app_publish`, offering the serving release or a skill.
- `gallery-listings`: `gallery_search` and the offers as a stranger reads them.
- `gallery-tools`: `app_published`, `app_unpublish`, `app_rate` and the reviews.
- `shared-skill`: the same verbs for a skill a space shares, over the stores,
  letters and seats a host lends.
- `gallery-ask`, `gallery-review`: asking to be listed, where something stands,
  and the decisions about it, each a directory write through the host's `Stamp`.
- `gallery-reputation`: how far something shared has spread.
- `public-site`: the platform's public pages as its cached entrypoint answers
  them: the gallery, the integration directory, the home app's pages, app
  pictures and pages at custom domains. `publicSite` takes the host's directory,
  app serving, guide and sign-in card.
- `shelf`: one offer per app, where an owner re-offered their own copy.
- `app-install-tool`, `app-update-tool`, `app-copies`: `app_install` and
  `app_update`, which release a copy takes and its files.
- `copy-rules`: what a copy takes of a publication (`taken`, `copying`), its pin
  (`pinned`), whether it may run out of the sandbox (`vetted`), and which
  release an update moves it to and whether that reloads its pages (`next`,
  `reloads`).
- `showcase`: what `app_set` and `app_files` ask of the gallery, as
  [@yaks/platform](../platform/README.md)'s `Showcase`.
- `publishing-work`: what the app tools and the publishing tools work over for
  one caller (`appWork`), and what proposing a change to an app takes
  (`proposalHost`), over the admission, stores, previews, trash and providers a
  host lends.

A copy's release takes the packages its publication was compiled with
(`@yaks/esbuild/hashed` `Hashed.pinned`), so an install starts as published
whatever the @yaks packages have changed since; a publication with no import map
of its own is compiled by today's.

Where a copy lands and the sandbox it can be put in are every door's, so they
stay in `@yaks/platform/installs`.

## The public pages

A host lends the site's header (@yaks/site/shell `Drawn`) and who is signed in.

- `gallery-page`: the gallery, and an app as a card of it.
- `app-page`, `skill-page`, `publisher-page`: the page of one published app, one
  listed skill, and everything a space shares.
- `integrations-page`: the services a yaks app can call.
- `integrations-reach`: those services as the integration tools reach them.
- `app-picture`: the picture an app is shown by, and the address serving it.
- `home-examples`: the demo space's apps, spliced into the home page's file.
- `review-letters`, `review-ticket`, `review-page`: the letters a review is
  asked for with, the signed links they carry, and the page those links open.
- `review-reminders`: the letter a request still waiting is owed each week, to
  whoever reviews it.
- `reputation-view`: how a reputation and a standing are drawn.
- `gallery-demo`: the demo space's copy of a listed app.

## The install page

`@yaks/gallery/install-page` is the page where a person installs a listed app:
`installPage(host)` asks which space the copy goes in, sends a buyer to the
maker's checkout and back, and installs the release they paid for. The host
lends sign-in, the site's page, payments and the install itself.
