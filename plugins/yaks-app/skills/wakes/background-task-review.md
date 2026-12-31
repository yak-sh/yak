## Background task review

The Operator reviews open work on the space's Tasks page automatically. Tasks
added on that page go straight to chat. The Operator groups other newly
available tasks into one background request, including tasks whose prerequisites
have just finished and tasks back from a snooze. Unchanged lists cost no model
calls. A task moved in from another graph (it wears `carried{}`) is not
reviewed, on arrival or later: the Operator works it when asked.

The Operator checks what still needs doing, finishes work where possible and
records a reason when closing an outdated request. Look in Activity for the
report. Background turns also receive a brief with links to open tasks.

A task that someone else, or an agent, assigns to a person with `filed.assignee`
also appears once in that person's Updates, with a link to the task.

A schedule is not needed to notice an email, a text or any other new row: the
app's code can run as each one is written
([Running code when an email arrives](../mail/running-code-when-an-email-arrives.md#running-code-when-an-email-arrives)).
