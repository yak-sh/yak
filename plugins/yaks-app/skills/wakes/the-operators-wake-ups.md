## The Operator's wake-ups

A person's Operator keeps wake-ups of its own, outside every app, when they ask
it to come back to something: "remind me at 5", "check this tomorrow", "read my
mail every morning at 9". Its tools are `wake_new` (a `note` to act on, and
`at`, a time or a delay such as `10m`, and/or `every`, written as `wake.every`
is), `wake_list` and `wake_cancel`. Each is a `wake` row in the Operator's own
store, so it outlasts restarts and deploys. When a wake-up starts a conversation
turn, it appears as a system notice. The Operator uses the person's permissions
and the space's budget. It can send results to Updates with `notification_send`.

Both `wake_new` and `subscription_set` accept a `title` for the Watching list.
Use a label such as “Check your calendar each morning” and keep the Operator's
instructions in `note` or `say`. Open a row to read the full title. To ask about
the item, choose **Ask** followed by the Operator's name in the row's menu.

`wake_new` also accepts `tool` and `args`: the same tool name and arguments as
an immediate Operator call. Each occurrence records its own call and result and
uses the person's current permissions. A scheduled `code_mode` call takes its
script in `args.script`, just like an immediate one, and runs without a model
turn:

    { tool: 'code_mode', args: { script: 'return await tools.yaks.graph_query({q: ".invoice"})' },
      every: '0 9 * * 6 America/Detroit' }

With `brief` alone, each occurrence starts a fresh helper with its assignment
and the scheduled time. If you also specify a tool, the helper receives the
call's outcome. Use `note` to wake the conversation, optionally with the result
of a tool call.

`wake_list` includes the latest ten runs of each active schedule. Each run keeps
its transcript. The Operator uses `notification_send` for results that need your
attention. A failed call or helper also reaches the Operator's conversation and
the platform tracker, even if a checking helper succeeds.
