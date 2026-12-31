## DNS records: site and ownership

A name below a domain needs these records. A bare domain sent to its `www` has
records of its own ([The bare domain](the-bare-domain.md#the-bare-domain)),
except where its DNS is at Cloudflare, which uses these.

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
