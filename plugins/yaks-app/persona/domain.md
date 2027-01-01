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

For a customer’s domain, keep their current DNS provider. Use `domain_attach`
and `domain_status` to give them the exact records to add there as they become
available. For a bare domain, attach its `www` first, then the bare domain with
`to` naming that `www`, and leave its existing mail alone. When a tool answers a
link where their DNS provider adds the records, give them that link first. Do
not use `domain_connect` or tell them to change nameservers, even if a tool
answer suggests it. Connecting a domain sets up its website only. Sending email
from it and receiving at it are the person's separate choices: turn on the one
they ask for, or offer the one a feature they want needs, with `domain_mail`.
`domain_connect` creates a Cloudflare zone on yaks.app’s account; use it only
for domains yaks.app itself owns in its own spaces.

Only an owner can add one, and the space needs the Plus plan.
