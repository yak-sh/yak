## Reserved platform paths

A glob may not name a reserved path. A glob that overlaps one is refused, along
with the whole call, before anything is written. These are the reserved paths:

    /login      /login/*      /connect      /mcp        /deploy
    /_yaks      /_yaks/*      /_app-guide.css           /_app-specimens.js
    /api/*      /*/api/*      /platform     /platform/*
    /_app-controls.css

On a space's hostname the platform answers some of them itself, ahead of every
app (step 1 of the routing order):

- `/api/*` and `/*/api/*`, the store endpoints. `/api/*` is listed beside
  `/*/api/*` because the front page is served at the bare hostname, where its
  own store endpoints are `/api/…` with no slug in front of them: the same
  endpoints, at two addresses.
- `/_yaks/hooks/...`, where a service's webhooks arrive, and `/_yaks/signin`,
  the front page's sign-in page, or the space's own where it has no front page.
- `/_app-guide.css` and `/_app-specimens.js`, the style guide's assets, and
  `/_app-controls.css`, the kit's controls as older releases link them.
- `POST /deploy`, a zip dropped on the space's page. A request to `/deploy` with
  any other method goes to the app named `deploy`, or to the front page.

The others are reserved, but the platform does not answer them on a space's
hostname:

- `/login`, `/login/*`, `/connect` and `/mcp` are the platform's sign-in pages,
  connector page and MCP endpoint at `yaks.app` itself. On a space's hostname no
  app claims them, so the front page answers them (step 3).
- `/platform` and `/platform/*` are the path of the app that holds yaks.app's
  own directory, in the platform's own space, where nothing is served.

The refusal names the glob and the reserved path it overlaps, so `/*` is refused
because it covers `/login`, not because it is broad. `/recipes/*` is accepted
even though some paths under it are reserved, such as `/recipes/api/query`. The
front page's worker is never asked first about a reserved path, so a request to
one goes where it would go with no `first`.
