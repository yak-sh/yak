## Routing other apps' paths to the front page: `first`

`first` is a list of globs: the paths the front page's worker receives before
the app whose slug owns them. It is off until an owner sets it.

    app_set(app: 'home', first: ['/recipes/*', '/*/print'])

With that setting, `/recipes/lemon` goes to the front page's worker instead of
the recipes app, and so does `/garden/print`. The worker decides what to do with
such a request: redirect it, decorate it, serve a page of its own, or return
404, which passes the request on to the app that owns it, as a 404 from a worker
does everywhere else on yaks.app.

`*` matches any sequence of characters, including slashes. It is the only
wildcard, and there is no other pattern syntax: `/recipes/*` matches everything
under `/recipes/`, and `/*/print` matches `/print` under any path.

The globs are stored in a property of the same `home` component that marks the
front page, `home{first}`: a JSON list in one text property, since a property
holds a single value:

    { "entity": { "eid": "<the app>" },
      "home": { "first": "[\"/recipes/*\", \"/*/print\"]" } }

An app is the front page _because_ it has `home`, and its `first` globs are
stored in the same component. So only a front page can have globs:
`app_set(app, first: [...])` on an app that is not the front page is refused,
and passing `home: true` in the same call makes the app the front page and sets
its routing at once.

`app_list(app: 'home')` shows the front page's current `first` globs, so read
them before `app_set(first)`, which replaces the whole list.

`app_set(app, first: [])` routes every path back to its default, and the app
stays the front page. Empty is the default state: a front page is plain files
like any other app until someone changes that. Use `first` only when the front
page is meant to route the whole space. Setting `home: false` removes the `home`
component entirely, including its globs.
