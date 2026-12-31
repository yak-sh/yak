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
