## Guest albums: a link to one album

A `private` app can still let a guest without an account see one album and add a
few photos to it, from a link or a QR code. The link is a **pass**, and the
platform checks it on every request, not the app's code.

A pass is a row the app's owner or editor writes:

    let pass = crypto.randomUUID()
    await apply({
      entity: { eid: pass },
      pass: {
        read: `.photo.album=${album}|.attachment.pass=${pass}`,
        uploads: 10,
        from: event.starts,
        until: event.ends,
      },
      capture: { album },
    })

- `read` is a query of the rows the link opens, as a role's read ability takes.
  Each file a guest adds through the pass is marked `attachment{pass}`, so
  `.attachment.pass=<the pass>` opens what came in through it. Leave `read` out
  for a link that only takes photos and shows none.
- `write` is a query of the rows the link may change, for a guest who adds a
  caption or answers an RSVP.
  [Guest Links Without an Account](../guests/SKILL.md) covers it.
- `uploads` is how many files each browser holding the link may add. Leave it
  out for a link that only views.
- `from` and `until` bound when the link works. Without `until` it works until
  the row is deleted. Changing `until` or deleting the row takes effect on the
  guest's next request.
- The app's own component on the same row (`capture` here, declared in
  `vocab.json` like any other) says what the pass is for, so the owner's page
  can list an album's links and their photos:
  `.attachment.pass.capture.album=<album>`.

Then the owner's page asks for the link and shows it, or draws it as a QR code:

    let r = await fetch(`./api/pass/${pass}?page=camera`)
    let { link, until } = await r.json()

`page` is where the link lands, relative to the app's root. Only the app's
owners and editors can ask for a link. Opening it keeps the pass in the guest's
browser and sends them to that page. A link that ended, or has not started,
answers a page saying so.

Make separate passes for separate jobs. A capture pass at the door
(`uploads: 10`, a day long, no `read`) and a viewing pass sent afterwards
(`read: '.attachment.pass.capture.album=<album>'`, a week long, no uploads) are
two rows and two links. A guest who opened both holds both.

On the guest's page, `me()` says what their passes allow. `writes` is false
unless a pass has a `write` query, but `upload()` works while a pass has uploads
left:

    let who = await me()
    let left = (who.passes ?? []).reduce((n, p) => n + p.left, 0)
    show(left ? `You can add ${left} more photos` : 'This link has added all it may')

Each entry of `who.passes` is `{pass, writes, uploads, left, until}`. An upload
past the count is refused with `pass_used` and the message "This link has added
all the files it may. Ask whoever shared it for a new one." A pass with no
`write` changes no rows, so give it one for a guest's name or caption.

Do not build your own guest tickets, session tokens or upload routes in
`worker.js`. A token the app invents is checked only by the app's code. Its
uploads skip the platform's limits and its reads skip the store's privacy, and
no one can revoke it from the store. Never use an album's id as the secret in a
link either: anyone who can read one row naming it can open the album.
