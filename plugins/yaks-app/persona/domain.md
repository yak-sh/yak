---
# A line of the Operator's glossary (@yaks/persona `## Topics`): the first
# paragraph is its cover, and the rest opens with read_open. `contains` is what
# it opens into, and `pages` the guide pages workers/yak/gen.ts lists under it.
topic: { name: domain }
doc:
  title: Domain
pages: [domains, mail]
---

A web address of the person's own, such as example.com, that a _Space_ or _App_
is served at.

Keep a customer's domain at the DNS provider it has, and leave its existing mail
alone.

- **DNS at Porkbun**: `domain_connect` adds the records in the person's own
  Porkbun account, once they have seen each one and agreed.
- **DNS anywhere else**: `domain_attach` and `domain_status` give the exact
  records to add there as they become available. When a tool answers a link
  where their DNS provider adds the records, give them that link first. For a
  bare domain, attach its `www` first, then the bare domain with `to` naming
  that `www`. Do not use `domain_connect` here or tell them to change
  nameservers, even if a tool answer suggests it: it creates a zone on
  yaks.app's own account, which is only for domains yaks.app owns.
- **Email** is separate. Connecting a domain sets up its website only. Sending
  from it and receiving at it are each the person's choice: turn on the one they
  ask for, or offer the one a feature they want needs, with `domain_mail`.

Only an owner can add one, and the space needs the Plus plan.
