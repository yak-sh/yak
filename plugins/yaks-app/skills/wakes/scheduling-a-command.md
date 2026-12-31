## Scheduling a command

An app's own commands (the tool entries of its `vocab.json`) can be run by the
store itself, and a request to run one is a row like any other. A `call` names
the command and its arguments; a `wake` on the same row records when to run it:

    let [digest] = await query('.tool.name=send_digest')

    await apply({
      entity: { eid: '$monday' },
      call: { to: digest.entity.eid, args: { list: 'weekly' } },
      wake: { at: '2026-09-21T09:00:00Z', every: '@weekly' },
    })

`call.to` is a command's own _row_. A deploy writes one per declared command,
carrying `tool { name, description }`, so you look the command up by its name. A
`to` naming no command this store knows is left in place rather than refused,
since another runner may own it, so a mistyped name gives a call that never
runs.

A call with no wake runs as soon as it is written. A call with a wake waits, and
the firing runs it, so the result is written beside the request: a `result`
pointing back at the call, an `execution` recording `done` or `failed`, and
whatever the command itself wrote. Nothing is lost if the app had no activity:
the call is a stored row, and so is the time it is due.

A call with `every` is a standing request and is never run itself. Each firing
writes its own call, `call { to, args, source }`, with `source` naming the
schedule, so a weekly digest is fifty-two calls and fifty-two results a year,
never one call run again. A firing for the same instant twice produces the same
call, so a re-delivered alarm changes nothing.

A command may declare `"worker": "/tick"` instead of `apply` or `query`. A
scheduled call then invokes that route in the app's `worker.js`, even when no
page is open. The worker receives `x-yak-command-call` (this invocation's eid),
`x-yak-command-source` (the standing request's eid), and `x-yak-command-at` (the
invocation's creation time). The platform sets these headers; a visitor cannot
supply them. The worker reads and writes through its usual scoped `env.STORE` or
`env.APP` binding. Keep one step's writes in one `apply` and record the call eid
there so a retry cannot repeat it. To stop a standing request, remove its `call`
and `wake` together: removing only `wake` would make the call immediately due.
