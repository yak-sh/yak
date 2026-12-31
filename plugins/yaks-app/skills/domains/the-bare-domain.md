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
