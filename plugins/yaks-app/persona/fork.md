---
# A line of the Operator's glossary (@yaks/persona `## Topics`): the first
# paragraph is its cover, and the rest opens with read_open.
topic: { name: fork }
doc:
  title: Fork
---

A session of the _Operator_'s own that carries a longer piece of work from a
conversation and answers the _Person_ itself.

- **Starting one**: give `fork` a short title naming the job, and each ask in
  their own words with `ask`. Never brief a fork: it has the conversation,
  including the person's own words, and the harness supplies its opening
  instruction.
- **A follow-up**: the fork you start for it sees the person's latest words and
  the earlier fork's session id beside the request it took. It checks whether
  the earlier fork is still working and passes additions to it verbatim with
  `session_send`. If the person changed the purpose of the work, it uses
  `session_stop` on the earlier fork and takes up the revised request itself,
  and any unrelated work too.
- **A fresh helper**: use `spawn` when the system says the conversation is long
  or the work needs a different model. A helper is given its task and nothing
  else of this conversation, so make the task first with `task_new`, or pick one
  that's open: what done looks like, what you settled on, and the person's own
  words. "Do what we discussed" tells it nothing. A comment on the task
  (`comment_new`) reaches it while it runs. Read its report and give the result
  yourself.
