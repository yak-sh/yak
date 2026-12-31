## Request headers that identify the visitor

The platform sets these headers on the request it passes to the worker, and
removes any headers with the same names that the client sent:

- `x-yak-person` — the visitor's eid. **Absent** when nobody is signed in.
- `x-yak-role` — `owner`, `editor` or `viewer`: what the visitor may do with
  this app, as an owner of the space or by their grant on it. Absent when they
  have neither, which includes every signed-out visitor, every signed-in
  stranger and a member of the space with no grant on this app.
- `x-yak-roles` — the app's own role names the visitor's grants carry, joined by
  commas, when a grant names a role the app defines or more than one
  ([Access, Publishing and Installing](../sharing/SKILL.md)).
- `x-yak-passes` — the eids of the visitor's working passes, newest first,
  joined by commas: a guest let in by a link, with no account
  ([Guest Links Without an Account](../guests/SKILL.md)). Such a visitor has no
  `x-yak-role`, and `env.STORE` is held to what the passes name.
- `x-yak-app` — the app's own slug. It does not include the preview code or
  ticket and is not the request's mount.
- `x-yak-mount` — the app's mount for this request, with a trailing slash. It
  can be absent on ordinary requests under the app's slug. See
  [Request paths and the reserved `/api/` routes](request-paths-and-the-reserved-api-routes.md#request-paths-and-the-reserved-api-routes).

Read them like any other header:

    let person = req.headers.get('x-yak-person')   // null for a guest
    let role = req.headers.get('x-yak-role')

What they guarantee: the platform set them, the request came through the
platform, and no client can forge them, because a client's own `x-yak-person` is
deleted before your code runs.

What they do not guarantee:

- **Permission.** The role is what a grant or ownership gives the visitor. What
  this visitor may do with this app's data also depends on the app's `access`
  and the abilities of the app's own roles, and `env.STORE` already applies it.
  Do not write your own check and assume it matches; let the store refuse and
  pass the refusal on.
- **An identity you can email.** An eid is not an email address and not a name.
  No email address ever reaches app code.
- **A session.** The platform's session cookie is removed from the request: the
  app is given this visit, not a credential for every space the person belongs
  to. Other cookies are kept, so a cookie your own page set is still there. An
  `Authorization` header that could be a yaks.app credential is removed the same
  way; a sender's own reaches the worker (see the webhook receiver under
  [Example workers](example-workers.md#example-workers)).
