## Workflow rules and calls

With `@yaks/workflow`, an app stores a `workflow{}` linked to its steps with
`contains` edges. Each `step{match, write, when}` is a rule. When its
[query](https://yaks.app/docs/querying) matches, the store substitutes the
variables and writes the bundles in `write`. A new entity alias inside `write`
creates a fresh entity for each binding. `when: 'commit'` runs after the
matching write commits and is the default.

A step acts as whoever last changed it, at the access they hold when it runs. It
matches only rows they may read, and can write only what they could write by
hand: an editor's step can't write a `grant`. If they lose their access, the
step stops writing. It always runs after the matching write commits, even with
`when: 'write'`, so a mistake in a step never refuses someone else's write.

The first matched entity starts a `workflow_case{workflow, for}`. Each new row
the step creates has `made{case, step, binding}`. A later step that matches one
of those rows can continue the same case. A step runs once per case and binding,
so other writes that leave the bound values unchanged do not repeat its work.

A step can write `call{to, args}` to invoke an app command. Look up its
`tool{name}` row by name, as in
[Scheduling a Command](https://yaks.app/docs/wakes#scheduling-a-command), and
put its eid in `call.to`. A later step can match `result{call, value}` with
`result.call=$call`. A call a step writes runs as the step's author, not as
whoever made the matching write. A command that needs the uploader's own
permissions is called by the uploader's page instead.
