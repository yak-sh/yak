## Mail at the domain

Connecting or attaching a domain sets up its website and no email. There are two
separate choices, each turned on when the person wants it and off again later,
with `domain_mail`. When the Operator calls it, an owner approves it first. The
domain's row in Domains says which are on, and no page has a switch for them:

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
