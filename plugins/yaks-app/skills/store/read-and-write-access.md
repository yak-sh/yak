## Read and write access

Set an app's `access` with `app_new` or `app_set`.

- `public`: anyone with the link reads the app and its unrestricted data. Only a
  member (owner or editor) writes.
- `open`: anyone with the link reads _and_ writes. For example a vote page, a
  shared list or a party wall.
- `private`: the default for new apps. Members only, for reading and for
  writing. The pages are hidden too, not just the data: a stranger asking for
  `/diary/` is sent to sign in, and someone signed in who is not a member gets
  the same answer a wrong address gets. The app's own `worker.js` runs before
  that check, and `env.APP` lets it write as the app, so in a private app with a
  worker, the worker's own code decides who gets in.
- `friends`: confirmed friends of a space owner can also read. Writing needs a
  writer role. See [Access, Publishing and Installing](../sharing/SKILL.md).

A `viewer` reads a private app and never writes it. Writing the app's own files
(`PUT ./api/files/<path>`) is not governed by `access`: only an owner or an
editor can change those files, whatever the app lets its visitors save.

Call `me()` when the page loads, not after a write is refused, and in parallel
with the page's reads rather than before them, since no read waits on its
answer:

    let who = await me()
    if (!who.writes) {
      show(who.signIn ? `<a href="${who.signIn}">Sign in to post</a>`
         : who.invited ? 'Accept the invitation in your email, then come back.'
         : 'Only members of this app can post.')
    } else if (!who.person) show('<input name="who" placeholder="Your name">')

On a `public` app, check `writes` before accepting input so the visitor can sign
in before typing. On an `open` app, a signed-out visitor can create rows. The
store records the verified browser in `created.via` even when there is no
`created.by`. The browser ID identifies the row's owner while the visitor is
signed out; it does not supply an author name.

What `me()` returns:

- `person`: their eid, `null` when signed out.
- `via`: the verified browser ID, when available. This is the value to compare
  with `created.via` for rows with no `created.by`. It is not a person eid.
- `name`: what to call them, `null` when signed out. A name, never an email
  address.
- `role`: `owner`, `editor`, `viewer`, or `null`: the highest level they hold.
- `roles`: every role they hold on this app, its own app roles included
  ([Access, Publishing and Installing](../sharing/inviting-to-one-app-or-to-the-whole-space.md#app-roles-and-abilities)).
- `reads` / `writes`: this app's access, already worked out for this caller.
- `signIn`: the app's sign-in page, already carrying this page as its return
  address. `null` once they are signed in. It is set even on an `open` app,
  where signing in is not needed to write but a page may still want a named
  guest.
- `invited`: `true` when they are signed in, may not write to the app store yet,
  and the owner has invited them (`member_add`). The remaining step is the
  accept link in the email yaks.app sent them, which no page can follow for
  them.
- `join`: the role pressing Join gives them where the app's own rows list them,
  else `null` ([Access, Publishing and Installing](../sharing/SKILL.md)).
- `visit`: `null`, unless they are a stranger at a `private` published app,
  trying it out. They read its seed, and their first write gives them a store of
  their own, which only this browser reaches, for 90 days. Then it is `{kept}`:
  `kept` is `true` once they have installed the app and the store is theirs.
  yaks.app shows them a bar with a button that keeps it; a page can word its own
  prompt from this too.
