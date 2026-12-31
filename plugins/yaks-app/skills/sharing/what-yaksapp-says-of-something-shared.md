## What yaks.app says of something shared

Everything shared shows the same few signals, to a person and to an agent: on
its gallery card, on its own page (`/apps/<name>`, `/skills/<name>`), in the
integration directory (`/integrations`), and in what `app_published`,
`gallery_search`, `app_install` and `integration_list` answer.

- **Featured by yaks.app**: the platform features it, or the space that shares
  it. The platform admin puts the mark on, or takes it off, with
  **`gallery_feature(app | skill | integration | space, featured, by, via)`**,
  and only when yaks.app's owner asks.
- **Reviewed by yaks.app on a date**, and the version the code review read when
  there was one: an app or a skill we listed. Nothing in the integration
  directory is reviewed: a built one says it is built by yaks.app, and a custom
  one that its owner listed it without our review.
- **Installed by N other spaces**: the spaces that installed a copy, or for an
  integration connected it, other than the one that shares it. Counted when
  read, never stored.
- **Rated S of 5 by N spaces**: the mean of the latest rating from each of those
  spaces. A person rates something their space installed with
  **`app_rate(space, name | integration, stars, why?)`**, one to five stars and
  their own words if they have any. A rating from a space that has not installed
  it is kept, and counts once the space installs it. Counted when read, never
  stored.
