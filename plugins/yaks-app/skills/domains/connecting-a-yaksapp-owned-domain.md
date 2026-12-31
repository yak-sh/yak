## Connecting a yaks.app-owned domain

This nameserver procedure is only for domains yaks.app owns in its own spaces.
For customer domains, skip to
[Keeping their own DNS](keeping-their-own-dns-domainattach.md#keeping-their-own-dns-domainattach).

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
