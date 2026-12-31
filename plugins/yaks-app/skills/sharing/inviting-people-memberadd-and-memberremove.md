## Inviting people: `member_add` and `member_remove`

    member_add(email | friend | phone | name, app?, note?, role?, roles?, space?)
    member_remove(email | invite, app?, space?)

Any owner can invite people. A space can have multiple owners with the same
permissions. Each owner can manage Billing, Selling and Stripe setup,
Connections, membership, and deletion. Billing shows who the payment provider
bills for the subscription.

On the People page, choose **All of** followed by the space name for whole-space
access. A space **Owner** can also manage access and publish apps for others to
install. A space **Editor** can edit app content, change code and deploy. A
space **Viewer** can read. With `member_add`, omit `app` for a whole-space
invitation and pass `role: 'owner'`, `'editor'` or `'viewer'`. Inviting an
address that is already a member changes their role immediately.

An invitation is pending until the invited person accepts it by clicking the
link in the invitation email while signed in with the address it was sent to. If
they open that link before signing in, the page shows what the email said: who
invited them to which app, and the address to sign in with. Until they accept,
they have no access to the space: it is not in their listing, a bare app name
never resolves to it, and their agent is told nothing about it. If they sign in
with that address and open the app, they are told their invitation is waiting in
the email, where anyone else would get "No apps at this address." or a refusal;
on a `public` app, `me()` returns `invited: true` to the page, so it can tell
them before they type. Calling `member_add` again for them reports that they
have not accepted yet and sends another email. `member_remove` withdraws a
pending invitation the same way it removes a member.

In each space the caller owns, `app_list` lists every invitation not yet
accepted, with the date its latest email was sent, and counts everyone else.
When someone says they cannot get in, read this first. `app_list(app)` names
everyone who can open that app, and `app_list(people: true)` names the members
and each app's guests in every space the caller owns. An owner sees them all on
the People page of their dashboard (yaks.app/manage/people), where a waiting
invitation has a button that sends its email again.

To let an invited guest see or answer only their own rows without an account,
send them a link instead (<https://yaks.app/docs/guests.md>).
