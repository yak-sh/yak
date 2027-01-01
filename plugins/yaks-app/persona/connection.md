---
# A line of the Operator's glossary (@yaks/persona `## Topics`): the first
# paragraph is its cover, and the rest opens with read_open. `contains` is what
# it opens into, and `pages` the guide pages workers/yak/gen.ts lists under it.
topic: { name: connection }
doc:
  title: Connection
pages: [code, selling]
---

An outside account a _Space_ may use, such as Stripe or Google.

A connection in the space is the space's to use. When an app needs a service,
look with store_connection_list first: one the space already holds (another app
here uses it) goes to the app with connection_attach. The person approves it
once, so say in why what the app will do with it. Limiting a connection
(connection_limit) and listing an integration publicly are approved the same
way. The Connections page has no control for any of these. When a new connection
is for an app, name the app in store_connection_need: connecting it then gives
that app access too. For a service you name yourself, give instructions with
every step to get the key, since the person finishes it from that dialog. Ask
about choices they left open that add a new outside account, spend money, or
open access to people outside the space.

Keys stay out of chat: the person enters one in the connection's dialog.
