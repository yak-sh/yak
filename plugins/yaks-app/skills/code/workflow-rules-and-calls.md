## Workflow rules and calls

With `@yaks/workflow`, an app stores a `workflow{}` linked to its steps with
`contains` edges. Each `step{match, write, when}` is a rule. When its
[query](https://yaks.app/docs/querying) matches, the store substitutes the
variables and writes the bundles in `write`. A new entity alias inside `write`
creates a fresh entity for each binding. `when: 'commit'` runs after the
matching write commits and is the default. Use `when: 'write'` to add the
bundles to the matching transaction.

The first matched entity starts a `workflow_case{workflow, for}`. Each new row
the step creates has `made{case, step, binding}`. A later step that matches one
of those rows can continue the same case. A step runs once per case and binding,
so other writes that leave the bound values unchanged do not repeat its work.

A step can write `call{to, args}` to invoke an app command. Look up its
`tool{name}` row by name, as in
[Scheduling a Command](https://yaks.app/docs/wakes#scheduling-a-command), and
put its eid in `call.to`. A later step can match `result{call, value}` with
`result.call=$call`. An after-commit step uses the actor of the write that
matched it. A model reply is authored by the model. A command that needs the
uploader's permissions should start from the uploader's write, as in the example
below.
