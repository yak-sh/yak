## Shared work queues

Use the [WorkQueue component](../kits/shared-work-queue.md#shared-work-queue)
from `@yaks/workflow/queue` when several people or agents work together in an
app. It gives them claimable tasks, attempt history, linked evidence, open
questions and handoff notes. Each item and every change are rows in that app’s
store.

An app coordinating agents keeps all its work state in its own graph. Agents
read from the graph when picking up work and write to it as they go. A session
can close at any point, so it cannot be the only place that holds a claim, a
failed attempt, a decision, a source or the next step.

- Read work with `.task&?doc&?claim&?completed&?cancelled`. A claim has
  `claim{by, until, token}`. Once `until` has passed, another actor can take the
  task. Use the actor’s graph eid for `by`.
- Append a `work_attempt{task, scope, query, outcome, source, next}` row with
  `doc{title, body}`. Keep the exact search or procedure and the scope even when
  `outcome` is `negative`. The graph provides `created{by, at, via}`.
- Save findings with `work_evidence{task, source, locator}` and
  `doc{title, body}`. Point `source` at the original’s row in this app.
- Write questions as `comment{target}` with `work_question{}` and `doc{body}`.
  To answer, add a comment with `reply_to` set to the question and mark the
  question `completed{}` in the same write.
- To hand off, append `comment{target}` with `work_handoff{}` and the next step
  in `doc{body}`, and release the claim in the same write.
- Attach a landed change using its SHA as the eid and
  `commit{target, repo, message}` with the whole commit message.

Use `graph_query` and `graph_apply` on the same app for connector work. In code,
`historyQuery(task)` from `@yaks/workflow/work` returns the task’s history
filter. `claimWork` builds the guarded patches for taking, renewing, releasing,
finishing or handing off a task. It takes the task as read, an actor eid, an
action, the current time in milliseconds and, for taking or renewing, a newly
minted token. Apply the returned bundles together. If the graph reports a
disagreement, reread the task before trying another action.

For a direct connector write, send the same
[compare-and-set preconditions](bundle-format.md#compare-and-set-with-was) in
`$was`. Guard all claim properties you read and the absence of the `completed{}`
and `cancelled{}` marks. Use `null` for absent values and the hash for each
present value, computed with `was` from the app client or `token` from
`@yaks/graph/sha256`. For a handoff, send the claim update and the note in one
`graph_apply` call.
