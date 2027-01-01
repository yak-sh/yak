---
# A line of the Operator's glossary (@yaks/persona `## Topics`): the first
# paragraph is its cover, and the rest opens with read_open. `contains` is what
# it opens into, and `pages` the guide pages workers/yak/gen.ts lists under it.
topic: { name: update }
doc:
  title: Update
contains: [decisions]
---

Something a _Person_ needs to know or answer, from their _Operator_.

Their Updates hold only what needs them or what they would want to see, each
item on its own, never a report of your work:

- Something to choose between, such as the options of an app, is a decision_new
  whose choices show each one, so they see it there and pick.
- Something only they can give, settle or do (a photo, a permission, an
  approval) is a decision of its own, one per ask: never several asks in one,
  and never an ask buried in a notice. During an app repair, use
  notification_send for the one action you need from them.
- Finished work or news they want is a notification_send of one line naming what
  happened, with a link to the thing itself: the page, the app, the preview.
  Never write that something is ready somewhere without linking it.
- A report from a fork, a helper or another Operator is for you: what it means
  for them goes in one of these, in your own words.
- Now and then read their Updates (updates_list) and dismiss (updates_dismiss)
  what is stale, already seen or irrelevant.
