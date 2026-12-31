---
name: domains
description: 'Custom Domains (yaks.app). Serving a space or one of its apps at a domain the person already owns, and mail at it. Connecting the domain by switching its nameservers: domain_connect, the one change the person makes at their registrar, DNSSEC, keeping their email working, checking with domain_status, following up with a wake, and a domain another company has locked. Keeping their own DNS: domain_attach, the site and ownership records, provisioning status and why a domain stays pending. Turning sending and receiving email on or off: domain_mail. Buying a domain, and domain_detach.'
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
([A domain at Porkbun](a-domain-at-porkbun.md#a-domain-at-porkbun)). For any
other customer domain, use `domain_attach` and keep the existing DNS provider.
Do not create a zone with `domain_connect` or ask for a nameserver change for
one, even if a tool response suggests it.

- **Connect a yaks.app-owned domain** with `domain_connect`. This creates a zone
  on yaks.app's Cloudflare account and is for domains yaks.app owns in its own
  spaces. yaks.app answers the domain's DNS and writes every record.
- **Keep their own DNS** with `domain_attach`. The person adds each record
  themselves. That works for a name below a domain (`www.example.com`,
  `shop.example.com`), and for a bare domain (`example.com`, with nothing in
  front) that sends its visitors to its `www`
  ([The bare domain](the-bare-domain.md#the-bare-domain)).

Back to the map: <https://yaks.app/docs.md>

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [A domain at Porkbun](a-domain-at-porkbun.md)
- [Plan requirement](plan-requirement.md)
- [Connecting a yaks.app-owned domain](connecting-a-yaksapp-owned-domain.md):
  Who you are helping; The steps; Preparing the domain: domain_connect; DNSSEC
  is turned off first; Their email keeps working; The one change at their
  registrar; Checking that it is live: domain_status; Following up with a wake;
  Moving the domain's registration to yaks.app; A domain another company has
  locked
- [Buying a domain](buying-a-domain.md)
- [Keeping their own DNS: domain_attach](keeping-their-own-dns-domainattach.md)
- [DNS records: site and ownership](dns-records-site-and-ownership.md)
- [Mail at the domain](mail-at-the-domain.md)
- [The owners' setup step](the-owners-setup-step.md)
- [Approving the records at their DNS provider](approving-the-records-at-their-dns-provider.md)
- [Adding the records at their DNS provider](adding-the-records-at-their-dns-provider.md)
- [The bare domain](the-bare-domain.md)
- [Provisioning status](provisioning-status.md)
- [Troubleshooting a domain that stays pending](troubleshooting-a-domain-that-stays-pending.md)
- [Detaching a domain](detaching-a-domain.md)
- [Erasing a space or an app](erasing-a-space-or-an-app.md): Managing DNS
  records
