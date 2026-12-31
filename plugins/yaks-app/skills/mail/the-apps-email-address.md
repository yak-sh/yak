## The app's email address

    <space>.<app>@yaks.app        ada.cookbook@yaks.app
    <space>@yaks.app              ada@yaks.app — the space's front page

The address at yaks.app has one dot before `@yaks.app`. The part before the dot
is the space, the part after is the app; the bare space name is the app that
space made its front page with `app_set(app, home: true)`. Every space has these
addresses, on every plan.

A space on a paid plan (the Plus plan or the Pro plan) also takes mail at its
own subdomain, which is set up the first time the space sends or receives an
email:

    <app>@<space>.yaks.app        cookbook@ada.yaks.app — that app
    <anything>@<space>.yaks.app   clerk@ada.yaks.app — the space's own mailbox

An app's name there is that app's address, and any other name (`clerk@`,
`treasurer@`) reaches the space as `<space>@yaks.app` does, so a reader can tell
`clerk@` from `treasurer@` by the email's `mail.to`. Setting it up takes a few
minutes after that first email, and `app_list` says each app's addresses once it
is set up. A free space has only the addresses at yaks.app. A space that leaves
its paid plan keeps receiving at its subdomain. A domain attached to the space
or an app takes mail the same way once an owner turns receiving on for it, and
sends once sending is turned on (`domain_mail`;
<https://yaks.app/docs/domains.md>, "Mail at the domain").

Case does not matter (`Ada.Cookbook@Yaks.App` is the same mailbox). Underscores
cannot be used in an address, at yaks.app or upstream, so an app whose slug has
one has no mailbox.

A new email is sent from the app's address at yaks.app, and a reply is sent from
the address the email it answers was written to: an email to
`clerk@ada.yaks.app` is answered from `clerk@ada.yaks.app`. When the app or the
space is renamed, its old addresses still reach it, the same way a link to its
old path still opens: email to them keeps arriving until another space or app
takes the name, and new email is sent from the new address.

To have one app take over another's address, rename the app that holds it aside,
then rename the new app to that name. Here `hub` takes over the address of
`inbox`:

    app_set(app: 'inbox', slug: 'inbox-old')   email to inbox still reaches the old app
    app_set(app: 'hub', slug: 'inbox')         email to inbox now reaches the new app
    app_set(app: 'inbox', slug: 'hub')         optional: the new app is hub again, and
                                               email to inbox still reaches it

Every email sent during these renames is delivered, to one app or the other.
Emails the old app already received stay in it. To undo the move, rename the old
app back to `inbox`; if the new app still has that name, rename it first.
Renaming an app to a name another app has is refused and changes nothing.

An app in the trash receives no email. An email to `<space>.<app>@yaks.app`
bounces, and one to `<app>@<space>.yaks.app` reaches the space's own mailbox, as
any name there that is not an app's does. Rename the old app aside before
deleting it, and delete it only after the new app has taken the name.
