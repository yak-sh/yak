---
doc:
  title: Custom Domains
guide:
  slug: domains
  asks:
    - say: 'I bought ridgebakery.com elsewhere. Make it open our existing bakery site and tell me what I need to change at the registrar.'
      needs: ['tool:domain_attach']
  brief: serving a space or an app at a custom domain, with mail (nameservers, DNS)
  description: >-
    Serving a space or one of its apps at a domain the person already owns, and
    mail at it. Connecting the domain by switching its nameservers:
    domain_connect, the one change the person makes at their registrar, DNSSEC,
    keeping their email working, checking with domain_status, following up with
    a wake, and a domain another company has locked. Keeping their own DNS:
    domain_attach, the site and ownership records, provisioning status and
    why a domain stays pending. Turning sending and receiving email on or off:
    domain_mail. Buying a domain, and domain_detach.
---

# Custom Domains

A space is served at `<space>.yaks.app` and each of its apps at
`<space>.yaks.app/<app>/`. Either can also be served at a domain the person
already owns, such as `example.com`, and the `.yaks.app` address keeps working.

A domain serves one of two things, depending on what you name:

- **The space.** `ourbookclub.com` serves the space exactly as
  `yourname.yaks.app` does: the front page at `/`, every app at `/<app>/`. Each
  app is a path under the domain.
- **One app.** `example.com` serves that app at its root, and nothing else.

A space can have both at once, and an app in it can still have a domain of its
own: at the app's domain the app is served at the root, and at the space's
domain it is served at `/<app>/`.

A domain is attached to the space or the app itself, never to the `.yaks.app`
address it currently has. So when `space_set(slug)` or `app_set(app, slug)`
moves the `.yaks.app` address, the domain keeps serving exactly what it served
before, with nothing to re-attach and no DNS to change
(<https://yaks.app/docs/home.md>).

For a customer domain whose DNS is at Porkbun, use `domain_connect`: yaks.app
adds the records in the person's own Porkbun account
([A domain at Porkbun](#a-domain-at-porkbun)). For any other customer domain,
use `domain_attach` and keep the existing DNS provider. Do not create a zone
with `domain_connect` or ask for a nameserver change for one, even if a tool
response suggests it.

- **Connect a yaks.app-owned domain** with `domain_connect`. This creates a zone
  on yaks.app's Cloudflare account and is for domains yaks.app owns in its own
  spaces. yaks.app answers the domain's DNS and writes every record.
- **Keep their own DNS** with `domain_attach`. The person adds each record
  themselves. That works for a name below a domain (`www.example.com`,
  `shop.example.com`), and for a bare domain (`example.com`, with nothing in
  front) that sends its visitors to its `www`
  ([The bare domain](#the-bare-domain)).

Back to the map: <https://yaks.app/docs.md>

## A domain at Porkbun

When a domain uses Porkbun's nameservers, yaks.app can add its records there for
the person. They copy nothing and their nameservers stay as they are.

1. Call `domain_connect(app?, hostname)`. If the space has no Porkbun account
   connected, the answer links to where the person connects one. They choose
   **Approve on Porkbun** and approve it on Porkbun's site, with no key to copy.
   That access changes DNS records and nothing else. They can paste a key
   instead: it needs Porkbun's **DNS** permission and nothing that spends money,
   and **Domains** too only for changing nameservers.
2. Call it again. The answer names the Porkbun account and lists each record to
   be added and each one to be replaced. Nothing has changed yet. Show the
   person all of them, and say whose account it is.
3. Once they agree, call it with `confirmed: true`. yaks.app writes the records.
   The old site stays up until the new one is ready. A little later yaks.app
   adds one more, a `CNAME` starting `_acme-challenge` that the bare domain's
   HTTPS certificate needs. The bare domain moves once that certificate works.
4. `domain_status(hostname)` says when the domain is live. Until then it says
   "Waiting for you to agree to the records we add", or "Your records are being
   added. We are finishing up".

Every other record in their DNS stays, their email's included. Releasing the
domain removes only the records yaks.app added and puts back the ones it
replaced.

Porkbun has an **API Access** switch for each domain. When it is off, the answer
says where it is: on porkbun.com, open Domain Management, click **Details**
beside the domain, and turn on **API Access**.

yaks.app never buys, renews or transfers a domain through a person's Porkbun
account.

If `domain_connect` answers that connecting this way is not available, use
`domain_attach`.

## Plan requirement

Custom domains require a paid plan, the Plus plan or the Pro plan (or a space
that is explicitly exempt). If the space is not eligible, `domain_connect` and
`domain_attach` each return a message carrying the space's plan-settings link,
and set nothing up. Give the person that link to compare paid plans; never link
directly to checkout. The link is their space's
`https://yaks.app/manage/<space>/billing` page. If they need to sign in, the
normal sign-in flow returns them to that page. The sign-in email already offers
a single-use link; do not create or expose a login token in the conversation.
The ChatGPT connector explains the requirement without a Billing link.

Both paid plans allow any number of domains, each serving the space or one of
its apps. If a plan ever limits how many, `domain_attach` says the limit and how
many are attached. A domain that only forwards to another does not count.

Wait for the plan change before continuing. Keep using the existing `.yaks.app`
address in the meantime.

## Connecting a yaks.app-owned domain

This nameserver procedure is only for domains yaks.app owns in its own spaces.
For customer domains, skip to
[Keeping their own DNS](#keeping-their-own-dns-domain_attach).

### Who you are helping

The person owns a domain and probably bought it years ago from GoDaddy,
Namecheap or Squarespace. Many of the people you help this way do not know what
a URL is, and DNS, records and redirects are not words they use. They want their
site at their name. Your work is to reduce what they do to one change and to see
them succeed at it.

Good help here looks like this:

- You do the looking up, the checking and the waiting. Ask the person a question
  only when no tool answers it.
- They get one step at a time, with what they will see on their screen when it
  has worked.
- You say "nameservers", because that is the word on their registrar's screen
  and they have to find it there. One sentence says what it is: the setting that
  says which company answers for the domain. Nothing else about DNS needs
  teaching.
- You already know each registrar's screens. Describe where the setting is in
  your own words, for their registrar, and adjust when what they see differs.
- You tell them what stays the same: their domain is still theirs, still
  registered where it is and renewed there, and their email keeps working.

### The steps

1. `domain_connect(app?, hostname)` prepares the domain. With `app`, the domain
   will serve that app; without it, the space.
2. If DNSSEC is on, the person turns it off at their registrar, and you wait
   until `domain_status` sees it off, and a day more.
3. You go over the records found with the person, settle any that could not be
   copied, and call `domain_connect` again with `confirmed: true`. That answer
   gives the two nameservers.
4. The person replaces the domain's nameservers at their registrar with the two
   `domain_connect` gave.
5. `domain_status(hostname)` until it says the domain is live.
6. A wake, so you come back if they stop partway.

### Preparing the domain: `domain_connect`

`domain_connect` changes nothing the domain does today, so call it as soon as
the person names their domain. It takes the whole domain (`example.com`, or
`www.example.com`, which it reads as `example.com`). It sets up the domain's DNS
on yaks.app, copies the domain's live mail, site and verification records over,
and answers:

- **The registrar** the domain is at. Name it to the person ("your domain is at
  Namecheap"). Ask only when the answer says the registrar is not known, and
  then in their words: where they bought the domain, or who bills them for it
  each year.
- **The records found**, for the person to go over. **The two nameservers** to
  set at the registrar come once they have.
- **Whether DNSSEC is on.**
- **Whether the domain has email.**
- **Any live record it could not copy**, and any lookup DNS did not answer,
  where a record may have been missed.

Calling it again is safe. It makes nothing twice and answers where the domain
stands.

DNS has no list of a domain's names, so `domain_connect` finds the ones in
common use and the ones those lead to. A name of the domain's own that nothing
points at is missed. Before the switch, ask the person what else uses the
domain, in their words: a newsletter, a store, a calendar, a booking page, a
door or phone system. If something does, look for its record at their present
DNS provider and settle it as you would one that could not be copied.

Once they agree nothing is missing, call `domain_connect` again with
`confirmed: true`.

Once the nameservers have switched, the old site stays up until yaks.app is
ready at both names. Then `www.<domain>` serves the space or app and the bare
domain sends its visitors there, or the other way round where the old site sent
`www` to the bare domain.

### DNSSEC is turned off first

When `domain_connect` says DNSSEC is on, it has to be turned off at the
registrar before the nameservers change. Left on, the domain stops answering for
everybody once they change, site and email both.

Tell the person where the DNSSEC setting is at their registrar and have them
turn it off. Then call `domain_status` until it no longer says "Waiting for
DNSSEC to be turned off", which can take an hour after they change it. DNS
servers elsewhere can hold the old setting for a day more, so the nameservers
are given a day after it is seen off. `domain_status` says when; set a wake for
then.

### Their email keeps working

When the domain has email, its mail records are copied over, so the mailboxes
they have keep working through the switch with nothing to do. Say so before they
ask; it is what people worry about most. Connecting turns on no email of ours.
Sending from the domain and receiving at it are separate choices (see "Mail at
the domain" below).

When `domain_connect` lists live records it could not copy, each one stops
answering once the nameservers change. Settle every one before the person
switches:

- Call `domain_connect` again. It tries the copy again.
- For one still listed, find out what it is for. Its name and value usually say
  (a mail provider, a site verification, another service), and the person may
  know which services they use with the domain.
- One that nothing uses any more can be left behind, with the person's
  agreement.
- One that is in use holds the switch. Tell the person the switch is waiting and
  why, and send the record and the domain to the yaks.app team with `feedback`.

### The one change at their registrar

The person signs in at their registrar, opens the domain, finds its nameservers
and replaces every nameserver listed with the two `domain_connect` gave. Most
registrars have a choice between their own nameservers and custom ones; the
person chooses custom and enters the two. Give the two nameservers as text they
can copy, each on its own line.

They add no records, and nothing about the domain's registration or renewal
changes.

Some people cannot sign in at their registrar, or someone else bought the domain
for them. Help them find who can: the account that gets the renewal email is the
one that can make the change.

### Checking that it is live: `domain_status`

`domain_status(hostname)` answers, for a connected domain:

- where the switch stands in one sentence: "Waiting for DNSSEC to be turned off
  at …", "Waiting for the nameservers to change at …", "The nameservers have
  changed. We are finishing up", or "Live";
- the nameservers to set and the ones seen now;
- whether `https://<domain>/` and `https://www.<domain>/` answer;
- whether each mail record the domain had still answers as before.

Call it after the person says they made the change, and tell them what it found
in plain words. If the nameservers seen now are still the old ones, the change
may not have been saved, or a nameserver was mistyped; have them read back what
their registrar shows.

Once the switch is seen, yaks.app attaches both names and writes the site
records itself, and those of any email turned on. `domain_status` does this when
called, and it also happens hourly with nobody looking. The domain is done when
the sentence is "Live", both addresses answer and every mail record answers as
before. If a mail record no longer answers, say so to the person and send it to
the yaks.app team with `feedback`.

### Following up with a wake

A registrar usually switches within minutes and can take a day. When the person
leaves before the domain is live, whether they have made the change or not, set
a wake with `wake_new` to call `domain_status` again, the next day for example,
and tell them then what you found: that it is live, or what is still to do. Keep
following up until it is live or they say to stop.

A setup that has waited 25 days for its nameservers is removed, and the space's
owners are told by email. Nothing about the domain has changed when that
happens. The hostnames the setup made go with it; one that was attached or live
before stays on Domains, and the email names it. A domain that was live and then
changed to other nameservers keeps its setup for at least a week, and the owners
are told by email when it is gone. `domain_connect` again remakes it.

### Moving the domain's registration to yaks.app

Connecting a domain leaves it registered where it is, and the person keeps
paying their registrar for it. Once the domain is live, offer to move its
registration to yaks.app too, so that the domain and the site are renewed in one
place at the registry's price with no markup. It is optional, and the site works
the same either way.

A transfer needs the domain to be at least 60 days old, unlocked at its current
registrar, and an authorization code from that registrar, and it takes about
five days. The yaks.app team makes the transfer by hand. If the person wants it,
send their request with `feedback`.

### A domain another company has locked

`domain_connect` can answer that the company that runs the domain now has locked
it. That is usually a company that ran the person's site before, or an employer,
and only they can release it. Tell the person this, help them work out who that
is, have them ask that company to release the domain, and call `domain_connect`
again once it has.

## Buying a domain

In your space’s settings, open **Domains**. **Search** in the title bar filters
domains the space already owns. To check a new name, type a name or a few words
under **Find a domain**. Results show availability, the price for the first
year, and the registrar’s yearly renewal price. An agent can search with
`domain_search(query)` and send you to the same Domains page.

You pay the registrar’s price for the first year with no markup. The Pro plan
and the Plus plan billed yearly cover up to $12 per year toward one domain
renewal. Your first purchase is the default. To change it, choose **Make
included domain** beside another domain in the space. You pay any remainder and
the registrar’s full price for other domains.

When payment is due, open **Domains** to review the price and pay before the
registration expires. A domain you bought through yaks.app can renew even after
the space moves to the free plan. An owner’s Operator is also told when a
renewal payment is refunded, or when preparing a renewal that is due soon keeps
failing.

The domain belongs to your space. When it appears in **Your domains**, choose an
app and save to attach it. You can choose another app or **Unattached** at any
time. yaks.app sets up the rest for you.

To transfer a domain, open **Transfer** beside it and pick the space to receive
it: one of your spaces, one you are a member of, or a friend's. An owner of that
space can accept the offer in **Updates**. Acceptance moves ownership and
renewal to the receiving space. The domain arrives unattached, and its renewal
then follows the receiving space's plan.

To move a domain you bought to another registrar, write to hello@yaks.app from
the email address you sign in with, and name the domain. We unlock it and send
you its authorization code, which you enter at the new registrar. A domain
cannot move in the first 60 days after it is registered. Moving it does not copy
its DNS records, so say in your letter whether you will keep using it with
yaks.app.

A paid order that cannot be registered is refunded in full.

## Keeping their own DNS: `domain_attach`

This section and the ones after it, through "Troubleshooting a domain that stays
pending", are for a person who keeps managing their own DNS: they add the
records where that DNS is. Use this path for customer domains.

- `domain_attach(app?, hostname, to?)` lists the site and ownership TXT records.
  It sets up the website only and turns on no email. For a bare domain, attach
  its `www` first, then the bare domain with `to` naming that `www`
  ([The bare domain](#the-bare-domain)). With `app`, the domain is attached to
  that app; without it, to the space. With `to`, another domain already attached
  to the same place, this one sends every visitor there once both are live,
  instead of serving the place itself. Attaching an attached domain again sets
  `to`, retries the setup of email already on, and restores an attachment from
  the trash, as Restore on the space's **Trash** page does. Only an owner may
  attach a domain.
- `domain_status(hostname?)` — reports what each domain points at, which of its
  web records have been found (see "Provisioning status" below), and which of
  its mail records have arrived. For a bare domain that sends visitors to its
  `www`, it lists each record as it is ready to add. Omit `hostname` to list
  every domain in the space.
- `domain_mail(hostname, send?, receive?)` turns sending from a domain, or
  receiving at it, on or off (see "Mail at the domain" below).
- `domain_detach(hostname)` — moves the attachment to the trash. The name and
  its mail stay held. The app keeps its data, files and `<space>.yaks.app`
  address. `domain_attach` restores the attachment.
  `domain_detach(hostname, purge: true)` asks an owner to release it for good
  through the confirmation page.

A domain points at one space or app, and a hostname can be attached to only one
place on the whole platform. `www.example.com` and `example.com` are two
hostnames, so attach both if the person wants both. To have the site answer at
one of them, attach the other with `to`:
`domain_attach(app, hostname:
'example.com', to: 'www.example.com')` sends every
visitor to the bare domain on to `https://www.example.com`, path and query kept,
once both are live; until `www.example.com` serves, `example.com` shows the
place itself. Detaching `www.example.com` makes `example.com` serve the place
again. The records `example.com` needs are in
[The bare domain](#the-bare-domain).

## DNS records: site and ownership

A name below a domain needs these records. A bare domain sent to its `www` has
records of its own ([The bare domain](#the-bare-domain)), except where its DNS
is at Cloudflare, which uses these.

The **site record** directs traffic to yaks.app. `domain_attach` and
`domain_status` answer it with its type, name and value:

    CNAME   www.example.com   →   origin.saas.yaks.app

The **ownership TXT record** proves control of this hostname's DNS. Its name is
`_cf-custom-hostname.<hostname>` and its value is a token unique to this
attachment. Copy the exact name and value from `domain_attach` or
`domain_status`; a token from an earlier attachment does not verify this one.

**A name already showing a site** keeps showing it until yaks.app is ready.
While the name points somewhere else, the site record is not listed, and nobody
should change that record. Two TXT records come first: the ownership one, and
one at `_acme-challenge.<hostname>` that lets yaks.app make the name secure
early. Once both are found and the name is ready, `domain_status` lists the site
record with what the name holds now. The person changes that record; they never
add a second.

Set the listed records where the domain's DNS is managed. For `www.example.com`,
a panel that appends `example.com` needs `www` for the site record and
`_cf-custom-hostname.www` for the TXT record. The two names differ, so both can
be added.

The domain serves the space or app only after the TXT record is verified and
yaks.app has finished setting it up. A name already pointing to yaks.app proves
where traffic goes, not who owns the hostname. Existing active hostnames keep
serving. After ownership is verified, the TXT record can be removed; keep the
site record for as long as the domain should serve on yaks.app.

## Mail at the domain

Connecting or attaching a domain sets up its website and no email. There are two
separate choices, each turned on when the person wants it and off again later,
with `domain_mail`, under **Email** on the domain's row in Domains, or in its
step in Finish setting up:

- **Sending** (`send: true`): this space and its apps can write from addresses
  at the domain. It adds a signing key, records that report bounced email, and a
  DMARC policy (`v=DMARC1; p=none`, which blocks nothing) if the domain has
  none.
- **Receiving** (`receive: true`): email sent to the domain arrives here, so a
  township can have `clerk@example.org`. It adds one MX record, and a signing
  key if sending is off.

Turn on only what the person asks for, or what something they want needs. When
they want an address for an app at their domain, offer the one it needs:
receiving to get letters there, sending to write from it. An address at
`yaks.app` works without either.

A domain connected before these were separate keeps both, shown as on. A `www`
name takes no email; use its bare domain. Where the email goes depends on what
the domain already has:

- **A bare domain that takes no mail** (no MX record at `example.org`): mail is
  at the domain itself, `clerk@example.org`.
- **A domain that already takes mail**: mail is at `mail.example.org`, so the
  mailboxes they already have keep working and nothing is forwarded. Their
  existing MX record stays as it is; never tell them to change or delete it.
- **A name below a domain** (`shop.example.org`): mail is at
  `mail.shop.example.org`, because `shop.example.org` itself only shows the
  site.

At a space's domain, an app's name is that app's address (`recipes@example.org`)
and any other name (`hello@`, `office@`) reaches the home app's inbox and the
space's Operator. The Operator receives incoming correspondence as an update and
answers requests from authenticated editors and owners. At an app's domain every
address is the app's. A space owner can choose a sender address at the verified
mail domain when asking the Operator to write a letter. Replies from the inbox
use the address that received the original letter.

Email the domain has with another service is never changed. Receiving is refused
at a name whose email already goes elsewhere.

On a domain whose nameservers are ours, one bought on yaks.app, or one set up in
the person's Porkbun account once they have agreed to its records, turning one
on writes its records and turning it off removes them. Anywhere else
`domain_mail` lists only the records that choice needs, for the person to add.
If they are still being prepared, `domain_status` lists them when they're ready
and says which have arrived. Copy the exact names, values and MX priorities.
Turning one off lists the records the person can remove.

## The owners' setup step

A domain that is not serving yet is also a step for the space's owners in
**Finish setting up**, the card on their space's pages, and a row on their
Domains page. Both say where it stands in one plain line, the same on both while
a bare domain is not live, and link to their conversation with you. A domain
connected with `domain_connect` says the one thing left to do: turn DNSSEC off,
wait out the day after it, go over the records found with you, or set the two
nameservers, and where. The nameservers show only once the rest is done. The
step checks itself off once the domain is live, so a person who connects a
domain for someone else can leave the change to them. A domain and its `www` are
one step, or two when they open different places. A bare domain's step stays
open until it is live. For a customer domain, the step asks the Operator which
records to add at the current DNS provider. No record appears in the step. The
records to add are on Domains, under **Set it up myself** on the domain's row: a
name below a domain has them, and so does a bare domain sent to its `www`. A
domain bought on yaks.app has no step, since its records are written for the
buyer, and neither does a name under one, whose DNS yaks.app holds.

On Domains, **Use a domain you own** has a field for a domain's name and, once a
Porkbun account is connected, a list of the domains in it. What the person types
or picks arrives in your conversation as a request to set up the domain. For a
customer domain at Porkbun, answer with `domain_connect`
([A domain at Porkbun](#a-domain-at-porkbun)). For any other, answer with the
`domain_attach` records path.

## Approving the records at their DNS provider

Some DNS providers can add our records themselves. Where the person's provider
offers this for yaks.app, `domain_attach`, `domain_status` and `domain_mail`
answer a link beside the records, and the domain's row in Domains has an **Add
records** button. The person opens it, signs in at the provider, goes over the
records and approves them. They copy nothing, and their nameservers stay as they
are.

- **Each choice has its own link**: the website, sending email and receiving
  email. A website link never adds email.
- **Give the link exactly as answered.** It is signed, and changing any part of
  it makes the provider refuse it.
- **It adds only records that are ready and not found yet.** When a bare domain
  already shows a site, its addresses come later, so the person approves once
  more when `domain_status` answers a new link.
- **No link** means the provider can't add them, or one of the records doesn't
  fit. The person copies the records instead.

Approving is not the end of it: `domain_status` still says when each record is
found.

## Adding the records at their DNS provider

You know where each registrar and DNS provider keeps its records; say where in
your own words. Three things go wrong often enough to say:

- **The Name or Host field is a prefix at most providers, and the panel appends
  the domain itself.** Typing `www.example.com` there produces
  `www.example.com.example.com`. The person types `www`, and checks the record's
  full name after saving.
- **The site record is not proxied.** Where a provider offers to proxy a record,
  it is turned off for this one: a proxied record answers with the provider's
  own addresses, and the request never reaches yaks.app.
- **A registrar manages records only while the domain uses that registrar's
  nameservers.** If the domain's nameservers point elsewhere, the records are
  added there.

## The bare domain

A person who keeps their DNS can use the bare domain at any provider. Attach the
`www` first, then the bare domain sent on to it:

1. `domain_attach(app, hostname: 'www.example.com')`
2. `domain_attach(app, hostname: 'example.com', to: 'www.example.com')`

The bare domain then needs up to three records, which `domain_attach`,
`domain_status` and **Set it up myself** on its row in Domains list as each is
ready:

- **A security record**, a `CNAME` whose name starts `_acme-challenge`. It
  appears a few minutes after attaching, and lets the bare domain open securely.
  Call `domain_status` again to get it.
- **An `A` and an `AAAA` record** at the bare domain. If it already shows a
  site, these appear only once the security record is found and working, so the
  old site stays up until then. They replace the `A` and `AAAA` records there
  now; an old one left beside them keeps the domain from going live.

Every other record stays as it is, `MX` and `TXT` at the bare domain included,
so email is not affected. Give only the records the tools list: a `CNAME` added
by hand at the bare domain can delete what the name already has, its mail's
among them.

Where the bare domain's DNS is at Cloudflare, the tools list a site record and
an ownership record instead. Attached without `to`, a bare domain has records
only where its DNS provider takes a site record there.

## Provisioning status

For a domain whose DNS they manage, `domain_status` says which of its web
records have been found, and whether it is live:

- **TXT record** — found once DNS answers the exact name and value the tool
  gives for this attachment. Until then, the person adds it.
- **Site record** — listed only when it is safe to set (see "A name already
  showing a site" above), and found once the domain resolves to yaks.app. Until
  then, the person has not added it yet, or it has not propagated.
- **Finishing up** — every record is found, and yaks.app is putting the domain
  live, with HTTPS. It needs no action from anybody.

Tell the person which record is still missing, or that yaks.app is finishing up,
in plain words. Visitors see that setup is still in progress or that the domain
could not connect.

yaks.app checks again whenever a visitor reaches the domain, whenever somebody
opens its Domains page or its setup step, and whenever `domain_status` is
called. It also checks with nobody looking, once a day until the domain is live
and once a week after that, so a domain whose records have arrived goes live on
its own. When the records stay missing for a week or more, the next check sets
the domain up again, and its TXT record can have a new value. So give the person
the records `domain_status` answers at that moment, never ones kept from an
earlier answer.

Timing: DNS propagation usually takes minutes and can take a day, depending on
the old record's TTL. The domain is usually live a few minutes after that.
Nothing needs to be done in between; check again in five minutes rather than
changing anything.

## Troubleshooting a domain that stays pending

- **A CAA record on their domain.** It lists who may secure the domain for
  HTTPS, and the company yaks.app uses has to be on the list. Look for one when
  every listed record is found and an hour later the domain is still not live,
  or its site record is still not listed.
- **Another record at the same name.** The site record cannot share its name
  with another address record. Once `domain_status` lists the site record, it
  replaces an old A record at `www`; until then the old one stays.
- **Another company has locked the domain.** Only they can release it.
- **An old custom hostname from a previous platform.** If they moved from
  another site builder, the hostname may still be registered there, and that
  registration keeps taking precedence. They have to remove it at the old
  platform.
- **The record was saved with the domain doubled**:
  `www.example.com.example.com`. See "Adding the records at their DNS provider"
  above. This is by far the most common cause.

## Detaching a domain

`domain_detach(hostname)` puts the attachment in the trash and stops serving its
app or space there. The name and its mail stay held until an owner chooses to
purge it. Keep its DNS records if it may be restored: `domain_attach` with the
same hostname restores the attachment.

To release the shared name permanently, call `domain_detach` with `purge: true`
for an attachment already in the trash. It emails an owner a confirmation page.
Only their confirmation releases the hostname and removes its mail domain. After
that, remove its site, ownership TXT and mail records wherever its DNS is
managed, unless yaks.app added them in the person's Porkbun account: those are
removed for them.

A domain connected by its nameservers has its DNS here, so its records are
removed for them. The rest of the domain's DNS stays while any other name at it
is attached or in the trash: releasing `example.com` leaves `www.example.com`
and mail hosted elsewhere working. Releasing the last name removes all of the
domain's DNS records, mail included, and the confirmation page says so. Have
them change the nameservers at their registrar first if they still use the
domain or its email.

The app and its data remain at `<space>.yaks.app`.

## Erasing a space or an app

Permanently erasing a space gives back its hostnames and removes all the DNS
records of each domain it connected by its nameservers, mail included. In a
person's own Porkbun account, only the records yaks.app added are removed. The
confirmation letter and page name each one. A deleted space is erased this way
30 days after it was deleted, with no letter first. Before then, or before the
owner confirms erasing it sooner, have them set up its DNS with another
provider, mail records included, and change the nameservers at their registrar.

A domain bought through yaks.app is not erased. It stays registered, its name
stays held, and it moves to a space the owner owns, serving nothing until they
choose an app for it on that space's **Domains** page, which takes the Plus plan
or the Pro plan. An owner with no other space keeps it too: it moves to the next
space they own, and cannot be renewed before then. To move it to another
registrar, they write to hello@yaks.app. The confirmation letter and page say
where each one goes.

A space in the trash keeps its domains and their DNS. Only a renewal already
paid for goes through while it is there.

Permanently erasing an app leaves every domain that opened it with the space,
serving nothing. `domain_connect` points a connected one at another app,
`domain_attach` a name attached by its records, and the Domains page any of
them. Each can be released.

### Managing DNS records

Space owners can open **DNS records** on a domain’s row in **Domains**, or ask
its Operator to list, add, replace or remove records with `domain_dns`. The row
lists the records under what each does (your website, your email, proving
ownership, everything else) with its type beside it, and each has **Edit** and
**Remove**. **New record** opens one form: pick a type and it asks only what
that type needs, with TTL under **Advanced options**. Pasting what a service
says to add fills the form. Leave the name empty, or use `@`, for the domain
itself. With `domain_dns`, replace a record by giving the current record to
remove as well as its replacement.

For a DNS zone that yaks.app can manage, the Operator returns a preview link.
The preview shows exactly what will be removed and added and warns of possible
website or email disruption. A signed-in owner must confirm the preview before
any DNS record changes. Domains lists applied changes and offers **Review
undo**. Undo is another DNS change and needs a new confirmation. If DNS has
changed since that edit, review the current records and prepare a new change.

For a domain whose DNS is managed elsewhere, Domains says where, links to that
provider when its nameservers name one, and gives the records to copy there,
with no form. The Operator and Domains show public DNS lookups for it, not an
inventory of the zone. DNS record changes do not buy, renew or transfer a domain
or change the nameservers at its registrar.
