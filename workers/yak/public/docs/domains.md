---
doc:
  title: Custom Domains
guide:
  slug: domains
  brief: serving a space or an app at a custom domain, with mail (nameservers, DNS)
  description: >-
    Serving a space or one of its apps at a domain the person already owns, and
    mail at it. Connecting the domain by switching its nameservers:
    domain_connect, the one change the person makes at their registrar, DNSSEC,
    keeping their email working, checking with domain_status, following up with
    a wake, and a domain held on another Cloudflare account. Keeping their own
    DNS instead: domain_attach, the CNAME, ownership TXT and mail records, the
    bare domain, provisioning status and why a domain stays pending. Buying a
    domain, and domain_detach.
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

There are two ways to put a domain the person owns on yaks.app:

- **Connect it** with `domain_connect`. yaks.app answers the domain's DNS and
  writes every record. The person makes one change at their registrar: the
  domain's nameservers. This is the default, and the first half of this page.
- **Keep their own DNS** with `domain_attach`. The person adds each record
  themselves. Use it when they ask to keep managing their own DNS, or for one
  name below a domain (`shop.example.com`).

Back to the map: <https://yaks.app/docs.md>

## Plan requirement

Custom domains require a paid plan, the Plus plan or the Pro plan (or a space
that is explicitly exempt). If the space is not eligible, `domain_connect` and
`domain_attach` each return a message carrying the space's plan-settings link,
and set nothing up. Give the person that link to compare paid plans; never link
directly to checkout. The link is their space's
`https://yaks.app/manage/<space>/billing` page. If they need to sign in, the
normal sign-in flow returns them to that page. The sign-in email already offers
a single-use link; do not create or expose a login token in the conversation.

Both paid plans allow any number of domains, each serving the space or one of
its apps. If a plan ever limits how many, `domain_attach` says the limit and how
many are attached. A domain that only forwards to another does not count.

Wait for the plan change before continuing. Keep using the existing `.yaks.app`
address in the meantime.

## Connecting a domain the person owns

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
   until `domain_status` sees it off.
3. If any record could not be copied, settle it before the switch.
4. The person replaces the domain's nameservers at their registrar with the two
   `domain_connect` gave.
5. `domain_status(hostname)` until it says the domain is live.
6. A wake, so you come back if they stop partway.

### Preparing the domain: `domain_connect`

`domain_connect` changes nothing the domain does today, so call it as soon as
the person names their domain. It takes the whole domain (`example.com`, or
`www.example.com`, which it reads as `example.com`). It makes the domain's DNS
zone on yaks.app, copies the domain's live mail, site and verification records
into the zone, and answers:

- **The registrar** the domain is at. Name it to the person ("your domain is at
  Namecheap"). Ask only when the answer says the registrar is not known, and
  then in their words: where they bought the domain, or who bills them for it
  each year.
- **The two nameservers** to set there.
- **Whether DNSSEC is on.**
- **Whether the domain has email.**
- **Any live record it could not copy.**

Calling it again is safe. It makes nothing twice and answers where the domain
stands.

Once the nameservers have switched, `www.<domain>` serves the space or app and
the bare domain sends its visitors there.

### DNSSEC is turned off first

When `domain_connect` says DNSSEC is on, it has to be turned off at the
registrar before the nameservers change. Left on, the domain stops answering for
everybody once they change, site and email both.

Tell the person where the DNSSEC setting is at their registrar and have them
turn it off. Then call `domain_status` until it no longer says "Waiting for
DNSSEC to be turned off", which can take an hour after they change it. Give them
the nameservers only after that.

### Their email keeps working

When the domain has email, its mail records are copied into the zone, so the
mailboxes they have keep working through the switch with nothing to do. Say so
before they ask; it is what people worry about most. Mail the site sends goes at
`mail.<domain>` when the domain already has email, and at the domain itself when
it has none (see "Mail at the domain" below).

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

Once the switch is seen, yaks.app attaches both names and writes the site and
mail records itself. `domain_status` does this when called, and it also happens
hourly with nobody looking. The domain is done when the sentence is "Live", both
addresses answer and every mail record answers as before. If a mail record no
longer answers, say so to the person and send it to the yaks.app team with
`feedback`.

### Following up with a wake

A registrar usually switches within minutes and can take a day. When the person
leaves before the domain is live, whether they have made the change or not, set
a wake with `wake_set` to call `domain_status` again, the next day for example,
and tell them then what you found: that it is live, or what is still to do. Keep
following up until it is live or they say to stop.

A setup that has waited 25 days for its nameservers is removed, and the space's
owners are told by email. Nothing about the domain has changed when that
happens. `domain_connect` again remakes the setup.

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

### A domain held on another Cloudflare account

`domain_connect` can answer that the domain cannot be connected yet because it
is on another Cloudflare account with a zone hold. That account is usually a
company that ran the person's site before, or an employer, on Cloudflare's
Enterprise plan. Only whoever manages that account can release the hold. Tell
the person this, help them work out who that is and what to ask for (releasing
the zone hold on their domain), and call `domain_connect` again once it is
released.

## Buying a domain

In your space’s settings, open **Domains**. **Search** in the title bar filters
domains the space already owns. To check a new name, type a name or a few words
under **Find a domain**. Results show availability, the price for the first
year, and the registrar’s yearly renewal price. An agent can search with
`domain_search(query)` and send you to the same Domains page.

You pay Cloudflare’s price for the first year with no markup. The Pro plan and
the Plus plan billed yearly cover up to $12 per year toward one domain renewal.
Your first purchase is the default. To change it, choose **Make included
domain** beside another domain in the space. You pay any remainder and the
registrar’s full price for other domains.

When payment is due, open **Domains** to review the price and pay before the
registration expires. A domain you bought through yaks.app can renew even after
the space moves to the free plan. An owner’s Operator is also told when a
renewal payment is refunded, or when preparing a renewal that is due soon keeps
failing.

The domain belongs to your space. When it appears in **Your domains**, choose an
app and save to attach it. You can choose another app or **Unattached** at any
time. yaks.app sets up DNS and the certificate for you.

To transfer a domain, open **Transfer** beside it and pick the space to receive
it: one of your spaces, one you are a member of, or a friend's. An owner of that
space can accept the offer in **Updates**. Acceptance moves ownership and
renewal to the receiving space. The domain arrives unattached, and its renewal
then follows the receiving space's plan.

A paid order that cannot be registered is refunded in full.

## Keeping their own DNS: `domain_attach`

This section and the ones after it, through "Troubleshooting a domain that stays
pending", are for a person who asks to keep managing their own DNS, and for one
name below a domain. The person adds each record where their DNS is managed.
Offer `domain_connect` first to anybody else.

- `domain_attach(app?, hostname, to?)` provisions the hostname and, for any name
  but a `www` one, queues mail setup. It lists the CNAME and ownership TXT
  record for the web alongside any available mail records. With `app`, the
  domain is attached to that app; without it, to the space. With `to`, another
  domain already attached to the same place, this one sends every visitor there
  once it is live, instead of serving the place itself. Attaching an attached
  domain again sets `to`, finishes its mail if that could not be set up before,
  and restores an attachment from the trash, as Restore on the space's **Trash**
  page does. Only an owner may attach a domain.
- `domain_status(hostname?)` — reports what each domain points at, which of its
  web records have been found (see "Provisioning status" below), and which of
  its mail records have arrived. Omit `hostname` to list every domain in the
  space.
- `domain_detach(hostname)` — moves the attachment to the trash. The shared
  hostname, certificate and mail domain stay held. The app keeps its data, files
  and `<space>.yaks.app` address. `domain_attach` restores the attachment.
  `domain_detach(hostname, purge: true)` asks an owner to release it for good
  through the confirmation page.

A domain points at one space or app, and a hostname can be attached to only one
place on the whole platform. `www.example.com` and `example.com` are two
hostnames, so attach both if the person wants both. To have the site answer at
one of them, attach the other with `to`:
`domain_attach(app, hostname:
'example.com', to: 'www.example.com')` sends every
visitor to the bare domain on to `https://www.example.com`, path and query kept,
with a permanent redirect, once `example.com` is live. Detaching
`www.example.com` makes `example.com` serve the place again.

Where the bare domain's DNS provider takes no record at it (GoDaddy, Namecheap
hosting, or a provider yaks.app does not know), `example.com` attached with
`to: 'www.example.com'` asks for no CNAME or TXT record, so web visitors to
`example.com` do not reach yaks.app: it shows what it showed before, and goes to
www only once its nameservers change (`domain_connect`). `domain_status` gives
only its mail records. Never add a CNAME at the bare domain there: it can delete
the A and MX records the name already has.

## DNS records: CNAME and ownership TXT

The **CNAME** directs traffic to yaks.app:

    CNAME   example.com   →   origin.saas.yaks.app

The **ownership TXT record** proves control of this hostname's DNS. Its name is
`_cf-custom-hostname.<hostname>` and its value is a token unique to this
attachment. Copy the exact name and value from `domain_attach` or
`domain_status`; a token from an earlier attachment does not verify this one.

**A name already showing a site** keeps showing it until yaks.app is ready.
While the name points somewhere else, the CNAME is not listed, and nobody should
change that record. Two TXT records come first: the ownership one, and one at
`_acme-challenge.<hostname>` that lets the certificate be issued early. Once
both are found and the certificate is issued, `domain_status` lists the CNAME
with what the name holds now. The person changes that record; a name holds one
CNAME, so they never add a second.

Set the listed records where the domain's DNS is managed. For `www.example.com`,
a panel that appends `example.com` needs `www` for the CNAME and
`_cf-custom-hostname.www` for the TXT record. The TXT record's name is separate
from the CNAME's, so they can coexist.

The domain serves the space or app only after the TXT record is verified,
Cloudflare accepts the hostname, and its certificate is ready. A CNAME already
pointing to yaks.app proves where traffic goes, not who owns the hostname.
Existing active hostnames keep serving. After ownership is verified, the TXT
record can be removed; keep the CNAME for as long as the domain should serve on
yaks.app.

## Mail at the domain

An attached domain takes mail for the place it serves, so a township can have
`clerk@example.org`. A `www` name (`www.example.org`) takes none: attaching it
sets no mail up. For mail at the bare domain, also attach `example.org` (with
`to: 'www.example.org'`, so that once live it sends its visitors to www). For
every other name, where the mail goes depends on what the domain already has:

- **An apex that takes no mail** (no MX record at `example.org`): mail is at the
  domain itself, `clerk@example.org`.
- **A domain that already takes mail**: mail is at `mail.example.org`, so the
  mailboxes they already have keep working and nothing is forwarded. Their
  existing MX record stays as it is; never tell them to change or delete it.
- **A name below the apex** (`shop.example.org`): mail is at
  `mail.shop.example.org`, because the CNAME there is the only record DNS allows
  at that name.

At a space's domain, an app's name is that app's address (`recipes@example.org`)
and any other name (`hello@`, `office@`) reaches the home app's inbox and the
space's Operator. The Operator receives incoming correspondence as an update and
answers requests from authenticated editors and owners. At an app's domain every
address is the app's. A space owner can choose a sender address at the verified
mail domain when asking the Operator to write a letter. Replies from the inbox
use the address that received the original letter.

Resend provides five DNS records for the mail domain. Add the DKIM TXT record at
`resend._domainkey`, an MX and an SPF TXT record at `send`, a CNAME at `rsend`,
and the receiving MX at the mail domain itself. If `domain_attach` says mail
setup is pending, use `domain_status` to see the records when they're ready.
Copy the exact names, values and MX priorities. `domain_status` also reports
which records Resend has verified. If the mail domain has no DMARC policy, add a
TXT record at `_dmarc.<mail-domain>` with `v=DMARC1; p=none`.

## The owners' setup step

A domain that is not serving yet is also a step for the space's owners in
**Finish setting up**, the card on their space's pages, and a row on their
Domains page. Both say where it stands in one plain line and link to their
conversation with you. A domain connected with `domain_connect` says the one
thing left to do: the two nameservers to set, and where. The step checks itself
off once the domain is live, so a person who connects a domain for someone else
can leave the change to them. A domain and its `www` are one step. No record
appears in the step. A person who keeps their own DNS finds every record on
Domains, under **Set it up myself** on the domain's row. A domain bought on
yaks.app has no step, since its records are written for the buyer, and neither
does a name under one, whose DNS yaks.app holds.

On Domains, **Use a domain you own** is one field. What the person types arrives
in your conversation as "Connect <domain> to this space": answer it with
`domain_connect`.

## Adding the records at their DNS provider

You know where each registrar and DNS provider keeps its records; say where in
your own words. Three things go wrong often enough to say:

- **The Name or Host field is a prefix at most providers, and the panel appends
  the domain itself.** Typing `www.example.com` there produces
  `www.example.com.example.com`. The person types `www`, and checks the record's
  full name after saving. For the bare domain some panels take `@` and some take
  an empty field.
- **At Cloudflare, the CNAME's Proxy status is DNS only.** When the record is
  proxied, Cloudflare answers with its own addresses in the person's zone and
  the request never reaches yaks.app.
- **A registrar manages records only while the domain uses that registrar's
  nameservers.** If the domain's nameservers point elsewhere, the records are
  added there.

## The bare domain when they keep their own DNS

DNS does not allow a CNAME at a domain's apex: the bare `example.com`, with no
subdomain in front of it. Three ways through, best first:

**Connect the domain instead.** `domain_connect` makes the bare domain work at
every registrar, and the person adds no records. Offer it again at this point.

**Use the provider's ALIAS or ANAME record.** It takes the same value as the
CNAME, in a record type that is allowed at the apex. Porkbun has one ("ALIAS –
CNAME flattening"), and Cloudflare's DNS takes a CNAME at the apex and flattens
it. GoDaddy, Namecheap, Squarespace, Hover and Shopify have neither.

**Serve at `www`.** `domain_attach(app, hostname: 'www.example.com')` and a
CNAME at `www`. Then attach `example.com` with `to: 'www.example.com'` for the
bare domain, as described under "Keeping their own DNS" above.

## Provisioning status

`domain_status` says which of its web records have been found, and whether the
domain is live:

- **TXT record** — found once DNS answers the exact name and value the tool
  gives for this attachment. Until then, the person adds it.
- **CNAME record** — listed only when it is safe to set (see "A name already
  showing a site" above), and found once the domain resolves to yaks.app. Until
  then, the person has not added it yet, or it has not propagated.
- **Finishing up** — every record is found, and yaks.app is putting the domain
  live, issuing its HTTPS certificate if it has none yet. It needs no action
  from anybody.

Tell the person which record is still missing, or that yaks.app is finishing up,
in plain words. Visitors see that setup is still in progress or that the domain
could not connect.

yaks.app checks again whenever a visitor reaches the domain, whenever somebody
opens its Domains page or its setup step, and whenever `domain_status` is
called. When the records stay missing for a week or more, the next check sets
the domain up again, and its TXT record can have a new value. So give the person
the records `domain_status` answers at that moment, never ones kept from an
earlier answer.

Timing: DNS propagation usually takes minutes and can take a day, depending on
the old record's TTL. The certificate is usually issued a few minutes after
that. Nothing needs to be done in between; check again in five minutes rather
than changing anything.

## Troubleshooting a domain that stays pending

- **A CAA record on their domain.** A CAA record lists which certificate
  authorities may issue certificates for the domain, and the one yaks.app uses
  has to be on the list. Look for one when every listed record is found and an
  hour later the domain is still not live, or its CNAME is still not listed.
- **Another record at the same name.** DNS forbids a CNAME beside an A, AAAA or
  another CNAME at one name. Once `domain_status` lists the CNAME, an old A
  record at `www` is replaced by it, not left alongside. Until then it stays.
- **The domain is in somebody else's Cloudflare account, on hold.** Only that
  account's owner can remove the hold.
- **An old custom hostname from a previous platform.** If they moved from
  another site builder, the hostname may still be registered there, and that
  registration keeps taking precedence. They have to remove it at the old
  platform.
- **The record was saved with the domain doubled**:
  `www.example.com.example.com`. See "Adding the records at their DNS provider"
  above. This is by far the most common cause.

## Detaching a domain

`domain_detach(hostname)` puts the attachment in the trash and stops serving its
app or space there. The hostname, certificate and mail domain remain held until
an owner chooses to purge it. Keep its DNS records if it may be restored:
`domain_attach` with the same hostname restores the attachment.

To release the shared name permanently, call `domain_detach` with `purge: true`
for an attachment already in the trash. It emails an owner a confirmation page.
Only their confirmation releases the hostname and removes its mail domain. After
that, remove its CNAME, ownership TXT and mail records wherever its DNS is
managed. The app and its data remain at `<space>.yaks.app`.
