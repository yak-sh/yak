## Changing the space's address

    space_set(slug: 'ada-cooks')     the space is now ada-cooks.yaks.app
    space_set(title: 'Ada cooks')    changes only the space's display name

A title, of a space or an app, is its display name: one line, up to 80
characters. A newline in a title is converted to a space, and a longer title is
refused with its character count.

Only an owner of the space may change the address, at any time, with `space_set`
or from the address card on the space's settings page. Every app in the space
moves with the address, with its files and data, and each keeps its path, so
`ada.yaks.app/cookbook/` becomes `ada-cooks.yaks.app/cookbook/`.

An app rename also keeps the old path redirecting until another app takes it
with `app_new`, `app_install`, `app_set` or `app_restore`. Trashed apps free
their paths immediately.

**The old address keeps working until another space takes it.** It redirects to
the new address with the path and the query string kept, so a link somebody was
given a year ago still opens the same page. Email to `<old>.<app>@yaks.app` is
still delivered, and so are webhooks and `git` fetches sent to the old address.
A page left open at the old address keeps saving and stays live. What a browser
kept at the old address (`localStorage`, `sessionStorage` and IndexedDB, such as
settings and unsent text) is copied to the new one the first time that browser
opens an old link; anything already at the new address is kept. Notifications
and offline copies start again at the new address. The old name is available to
other spaces as soon as the space leaves it: if another space takes it,
everything sent to it reaches that space from then on. Tell the people who use
the old address about the new one.

    space_set(forget: 'ada')         the old address stops redirecting now

`forget` is the only part of a move that breaks something immediately: every
link and every email still sent to that address stops reaching anything. Only
use it when the person has said they no longer need the old address.

`app_set(app, slug)` does the same for one app's path within the space.

A few names are reserved for yaks.app itself, because at `<slug>.yaks.app` or
`<slug>@yaks.app` they would look like addresses of the platform: `login`,
`support`, `security`, `billing`, `status`, `admin`, `www`, `mail`, `docs`,
`api` and similar names. `space_new`, `space_set`, `app_new`, `app_set` and
`app_install` refuse one with a message saying so, and signing in as `support@…`
gives the space `support2`.

A move never changes the app's data (its store is named for the app, not for the
address), any custom domain attached to the space or one of its apps, the
members, what is published, or what the stats have counted.
