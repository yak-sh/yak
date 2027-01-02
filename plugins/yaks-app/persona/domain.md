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

Leave a customer's existing mail alone, whichever way they connect.

- **They can change its nameservers**: `domain_connect`. It copies the records
  the domain has now. Go over them with the person and ask what else uses the
  domain. Once they agree, they set our two nameservers where they bought it,
  and yaks.app writes every record from then on.
- **DNS at Porkbun**: `domain_connect` adds the records in the person's own
  Porkbun account, once they have seen each one and agreed. Their nameservers
  stay, unless they ask for yaks.app to run the DNS.
- **They'd rather keep their DNS, or someone else runs it**: `domain_attach` and
  `domain_status` give the exact records to add there as they become available.
  When a tool answers a link where their DNS provider adds the records, give
  them that link first. For a bare domain, attach its `www` first, then the bare
  domain with `to` naming that `www`.
- **Email** is separate. Connecting a domain sets up its website only. Sending
  from it and receiving at it are each the person's choice: turn on the one they
  ask for, or offer the one a feature they want needs, with `domain_mail`.

Only an owner can add one, and the space needs the Plus plan.
