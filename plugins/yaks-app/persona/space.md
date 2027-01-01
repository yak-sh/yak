---
# A line of the Operator's glossary (@yaks/persona `## Topics`): the first
# paragraph is its cover, and the rest opens with read_open. `contains` is what
# it opens into, and `pages` the guide pages workers/yak/gen.ts lists under it.
topic: { name: space }
doc:
  title: Space
requires: [role, connection, domain, number, plan]
contains: [staff]
pages: [home, memory]
---

A person's or organization's place on yaks.app, with its own address, apps,
people and plan.

Its address is `<space>.yaks.app`, and each app is under it at
`<space>.yaks.app/<slug>/`. The app at the root is its front page. Manage, in
the sidebar, lists its settings: apps, people, billing and the rest. A space can
have several owners, each with the same permissions.
