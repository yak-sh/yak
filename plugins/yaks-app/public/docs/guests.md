---
doc:
  title: Guest Links Without an Account
guide:
  slug: guests
  asks:
    - say: 'Send each invited household its own link so they can answer our RSVP without making an account.'
      needs: ['tool:pass_link']
  brief: letting an invited guest in without an account, by a link that opens and changes only their own rows (RSVPs, sign-up sheets, guest albums)
  description: >-
    Let an invited guest into part of a private app without an account or a
    sign-in: a wedding or party RSVP each household answers from its own link, a
    sign-up sheet people come back to, a guest photo album, a client's one
    project. A pass{read, write, uploads, from, until} row says which rows a link
    opens, which it may change and how many files it may upload, and the platform
    checks it on every request. Making passes, getting their links with pass_link
    or ./api/pass, emailing each guest theirs, me().passes on the page, the
    x-yak-passes header in worker.js, ending a link, and moving an app that signs
    its own cookies or keeps its own sessions onto passes.
---

# Guest Links Without an Account

A **pass** is a link that lets whoever holds it into part of an app, with no
account and no sign-in. The platform checks it on every request, so the app
keeps no session, cookie, code or signing key of its own.

Back to the map: <https://yaks.app/docs.md>

## Which way in to use

- **Somebody new sends you something once**, such as a sign-up or a question:
  use a form (<https://yaks.app/docs/forms.md>).
- **Somebody you invited comes back to their own rows**, such as a household
  answering an RSVP: use a pass, one for each guest or household.
- **Somebody works in the app under their own name**: invite them with
  `member_add` (<https://yaks.app/docs/sharing.md>).
- **Anyone may read or write everything**: set the app's `access` to `public` or
  `open`.

A pass is for an app whose `access` is `private` or, for writing, `public`. An
`open` app is written by anyone already, and a pass there limits nothing.

## Make a pass

A pass is a row an owner or editor of the app writes, with `graph_apply`, from a
page, or in `worker.js` through `env.APP`. This one lets a household read and
answer its own replies:

    await apply({
      household: { party },
      pass: {
        read: `.guest.party="${party}"`,
        write: `.guest.party="${party}"`,
        until: '2027-06-01T00:00:00Z',
      },
    })

- `read` is a query of the rows the link opens. Without it the link opens none.
- `write` is a query of the rows the link may add, change or delete. A row must
  match it before the change and after, so a household can't move a guest to
  another household or take one from it. `write` opens nothing for reading, so
  name the rows in `read` too.
- `uploads` is how many files each browser holding the link may add. Each is
  marked `attachment{pass}` (<https://yaks.app/docs/files.md>, "Guest albums").
- `from` and `until` bound when the link works. Without `until` it works until
  the row is deleted.

Both queries take what an app role's ability takes
(<https://yaks.app/docs/sharing.md>), and are held to by the same code, except
that `me` names nobody. `household` is the app's own component, declared in its
`vocab.json`, saying whom the pass is for.

`write` covers the whole row, so a holder may put any of the app's components on
a row it matches. Give a component that is not a guest's to write a `floor` of
`editor` in `vocab.json`:

    "invitation": { "component": true, "floor": "editor", … }

The platform's own floors apply as well: a pass never sends an email, changes a
price or makes another pass.

## Send each guest their link

`pass_link` answers the links of the passes you name, and `page` is where they
open:

    pass_link(app: 'wedding', passes: ['<eid>', '<eid>'], page: 'rsvp')

Then send each link to its own guest: `store_mail_send(app, to, subject, body)`
for each, or a text (<https://yaks.app/docs/texts.md>). A page or `worker.js`
gets one link from the app's own address, as an owner, an editor or `env.APP`:

    let r = await env.APP.fetch(`/pass/${pass}?page=rsvp`)
    let { link } = await r.json()

Whoever has a link has what its pass gives, and a guest can forward it. Give
each household its own, so that one can be ended without the others. Put nothing
behind a link that would do harm if it were passed on. Don't hand a pass to
anybody who types an email address: send the link to that address instead.

Opening a link keeps the pass in that browser and goes to the page. A browser
keeps its newest eight passes for an app.

## On the page

The page reads and writes as any page does, and the store holds it to the pass:

    let who = await me()
    if (who.passes.some((p) => p.writes)) showReplyForm()
    let guests = await query('.guest&?rsvp')

Each entry of `who.passes` is `{pass, writes, uploads, left, until}`, and
`who.writes` is true when any of them lets the guest change rows. A write
outside the pass is refused with a 403.

On a shared computer, let a guest leave:

    await fetch(`./api/pass/${pass}`, { method: 'DELETE' })

That takes the pass out of this browser. The link still works.

Someone who already has a role on the app, such as a viewer or its owner, keeps
to that role when they open a link: the pass adds nothing to it.

## In `worker.js`

`x-yak-passes` lists the eids of the visitor's working passes, newest first,
joined by commas. No visitor can set it. A visitor who came in by a pass has no
`x-yak-role`.

    let [pass] = (req.headers.get('x-yak-passes') ?? '').split(',')
    if (!pass) return new Response('Open your invitation link.', { status: 403 })
    let guests = await env.STORE.fetch('/query?.guest&?rsvp')

`env.STORE` acts as the guest and is held to their passes, so the worker checks
nothing itself. Use it rather than `env.APP` for the guest's own rows.

## End or change a link

Delete the pass row to end its link, or change `until`, `read` or `write`. It
takes effect on the guest's next request, in every browser that opened it.

## Moving an app off its own sessions

An app that signs a cookie, keeps a session row or checks a code in `worker.js`
can hand that work to passes and keep the links people already have:

1. Write one pass for each guest or household.
2. Where the old link arrives, look up whose it is through `env.APP`, get that
   pass's link and redirect to it.
3. Where a request brings the old cookie, do the same, until the last cookie has
   expired. Then delete the cookie code and its key.
