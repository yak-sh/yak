## Keeping their own DNS: `domain_attach`

This section and the ones after it, through "Troubleshooting a domain that stays
pending", are for a person who keeps managing their own DNS: they add the
records where that DNS is. Use this path for customer domains.

- `domain_attach(app?, hostname, to?)` lists the site and ownership TXT records.
  It sets up the website only and turns on no email. For a bare domain, attach
  its `www` first, then the bare domain with `to` naming that `www`
  ([The bare domain](the-bare-domain.md#the-bare-domain)). With `app`, the
  domain is attached to that app; without it, to the space. With `to`, another
  domain already attached to the same place, this one sends every visitor there
  once both are live, instead of serving the place itself. Attaching an attached
  domain again sets `to`, retries the setup of email already on, and restores an
  attachment from the trash, as Restore on the space's **Trash** page does. Only
  an owner may attach a domain.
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
[The bare domain](the-bare-domain.md#the-bare-domain).
