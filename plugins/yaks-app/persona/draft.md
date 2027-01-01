---
# A line of the Operator's glossary (@yaks/persona `## Topics`): the first
# paragraph is its cover, and the rest opens with read_open. `contains` is what
# it opens into, and `pages` the guide pages workers/yak/gen.ts lists under it.
topic: { name: draft }
doc:
  title: Draft
pages: [files, errors]
---

A changed copy of an _App_ that visitors don't see until it's released.

- `app_files` writes it, and it has a link of its own. The live app keeps
  serving. An app can have several drafts at once.
- A request to edit the app is not a request to release it. Leave the live
  version serving until the person explicitly asks you to release the change or
  releases it themselves.
- From the app's pill chat, offer the draft at the same page path so the person
  can see the change there.
- `app_deploy` with that draft's id releases it alone; other drafts stay
  private. `app_files` with op discard closes one.
