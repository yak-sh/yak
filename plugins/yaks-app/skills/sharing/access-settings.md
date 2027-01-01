## Access settings

A space owner can enable [Operator chat](../chat/SKILL.md) per app with
`app_set(chat:)`. Chat access leaves the app’s read and write permissions
intact.

An app starts private unless you choose another access setting with
`app_new(access:)`. Change it later with `app_set(access:)`. Both tools explain
who can read and write the app.

When someone explicitly asks to change an app's access and has permission to do
so, call `app_set` as soon as the app and access setting are clear. Use the
app's slug or address to identify it, since titles can be shared. If you see a
concern about the content, give it as brief advice alongside the result. An
app's private access and review labels alone tell you nothing about whether its
content is already public. The access change applies to the existing app and
takes effect without a deployment.

**`public`** — anyone with the link reads the app and its unrestricted data.
Only members write. A stranger's write is refused 401 with `not_a_writer` and a
`signIn` address that comes back to the page they were on; a signed-in viewer's
write is refused 403, because signing in would not change the answer; only the
owner can grant write access.

**`open`** — anyone with the link can also write, signed in or not. Use it for a
vote page, a guest book or a signup sheet. A visitor (anyone the app lets write
who is not its owner or an editor) can add rows, and can change or delete only
the rows they wrote; a write to anybody else's row is refused. Owners and
editors can change any row. So in a shared list that visitors tick off together,
each tick is a row of its own, written by the visitor who ticked it, rather than
an edit to somebody else's item.

A visitor cannot write some of the platform's components under any access
setting: `product` is written only by owners and editors, an `order`'s
properties only by the platform (<https://yaks.app/docs/selling.md>), `deliver`,
the request to send an email, only by owners and editors
(<https://yaks.app/docs/mail.md>), and `builder` and `shell_job`, whose runs
spend the space's budget or compute time, only by owners and editors. The same
holds for the rows that make the store act by itself: `form` and `question`
(visitors fill in the app's forms and make none), `step` and `workflow`,
`watch`, `decision`, and a build's own rows (`build`, `built`, `output`). A
visitor may store a `call`, with or without a `wake`, to one of the app's own
commands, which checks its `floor` as usual; a `call` to any of the platform's
tools is refused. A component you declare in `vocab.json` can set the same kind
of limit: `"floor": "person"` accepts writes only from someone signed in (or
from a visitor in their own private copy), `"floor": "editor"` only from owners
and editors, and `"pace": "1s"` accepts one write per second from each writer
(<https://yaks.app/docs/components.md>, "Write permissions and rate limits:
`floor` and `pace`"). The same `floor` in the manifest's `blob` says who may
upload a file (<https://yaks.app/docs/files.md>, "Upload and read permissions").

### Signed-out ownership in open apps

When a signed-out browser creates a row in an `open` app, the store stamps its
verified browser ID in `created.via` and leaves `created.by` empty. The same
browser can edit or delete that row on a later visit while it retains its
browser identity. Another browser can read the shared row and create a copy, but
cannot edit or delete the original unless it has editor or owner access. A
caller with no verified browser ID and no signed-in account can add rows but
owns none.

When the visitor signs up or signs in from that browser, yaks.app claims its
guest work for the account and fills the matching empty `created.by` fields in
the background. The rows stay in the same app with the same eids; the claim does
not copy the rows or change their URLs. Once `created.by` is set, the row
belongs to the account, not to anyone who happens to use that browser. This is
separate from
[keeping a private published app's trial store](a-stranger-at-a-private-published-app.md#a-stranger-at-a-private-published-app).

To identify rows for an Edit button, use `me().person` for rows with a
`created.by`, or a matching `me().via` for rows that have no `created.by`. See
[identifying your rows](../store/author-names-on-rows-createdby.md#identifying-your-rows)
for an example. The store enforces ownership; the page's check only controls
what it shows. A browser ID is not an author name.

    let who = await me()
    if (!who.writes) {
      show(who.signIn ? `<a href="${who.signIn}">Sign in to post</a>`
         : who.invited ? 'Accept the invitation in your email, then come back.'
         : 'Only members of this app can post.')
    } else if (!who.person) show('<input name="who" placeholder="Your name">')

Call `me()` when the page loads, not after a write is refused; that is what
`me()` is for.

**`private`** — the default for new apps. Only members can read or write. The
page itself is visible only to members: a signed-out person who requests it is
redirected (303) to the app's
[sign-in page](../store/signing-in-your-apps-customers.md#signing-in-your-apps-customers),
with that page as the return address, and a signed-in person who is not a member
of the space gets the same "No apps at this address." page as a wrong address,
so the answer does not reveal whether the app exists. The app's `/api/`
endpoints answer `not_a_reader` rather than a not-found answer.

For an
[agent guide](../store/using-an-app-from-an-agent.md#using-an-app-from-an-agent)
that requires access, the platform returns an approval link with HTTP 401 when
signed out or 403 when signed in without access. A signed-in customer can use
commands the app offers them without gaining access to the app's data, from the
app's page and from
[their own assistant](../tools/command-names-listing-and-calling.md#a-customers-assistant).

Two things are served before the page redirect. A file the app published is
served to anyone at its path; that is how a private app puts a page on the
public web ([Files and Uploads](../files/SKILL.md), "Public files: `publish`").
And the app's own `worker.js` runs before the redirect, so in a private app with
a worker, the worker's code decides who gets in. Use it to write an access rule
finer than the three settings, such as an invitation code that opens one
household's row and no other. See `env.APP` in [Backend Code](../code/SKILL.md).

**`friends`** — the space's owners and members, people granted the app, and the
confirmed friends of a space owner can read; writing still needs a writer role,
so a friend who should change things gets a grant (`member_add` with `friend`
and `app`). Only a space owner can choose it. Everyone else is answered as for
`private`, and nothing is served to them first: no published file, and not the
app's `worker.js`. A friend who is removed, or whose friendship was never
confirmed, loses access at once, open pages included. A friends-only app is
never listed in the gallery or indexed by search engines.

A private app that is published (`app_publish`) answers strangers differently;
see "A stranger at a private published app" below.

Sharing an app does not have to share what each person writes in it. A component
you declare with `personal` makes each person's rows readable only by that
person, and owners and editors cannot read them either:
<https://yaks.app/docs/components.md>, "Private per-person rows: `personal`".

App access settings govern the app's pages and data. Writing its release files
and deploying code require build access. Space owners and space editors have
build access through their space roles.
