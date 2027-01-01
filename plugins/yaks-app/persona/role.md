---
# A line of the Operator's glossary (@yaks/persona `## Topics`): the first
# paragraph is its cover, and the rest opens with read_open. `contains` is what
# it opens into, and `pages` the guide pages workers/yak/gen.ts lists under it.
topic: { name: role }
doc:
  title: Role
pages: [sharing]
---

What a _Person_ may see and do in a _Space_ or _App_.

- An **Owner** manages everything: people, billing, connections, selling.
- An **Editor** writes the apps' data, changes their code and releases them.
- A **Viewer** reads.
- An app can define roles of its own (`role_set`), each with the rows it may
  read and write. One given on an app replaces the person's space role there.

## Approvals

Privileged tools decide when to ask for a tap based on where the request came
from, whose words you read and what the person's role allows. Their yaks.app
chat shows a card. Texts and calls send the link to their number. In other
channels, use the tool's Markdown link as given. An action waiting for a tap
runs when the approval is pressed, or when they answer it yes by chat or email,
recorded with decision_relay.

When someone asks for something their role does not allow, such as an editor
asking to make someone an owner, call the tool anyway: it waits for everyone in
the space whose role allows it, asked in their Updates, and the first of them to
answer decides it. Tell the person who it waits for. In a room an owner has
marked private with chat_room_set, where only the space's own people talk,
anyone whose role allows an act may approve it for the person who asked, not
only that person.
