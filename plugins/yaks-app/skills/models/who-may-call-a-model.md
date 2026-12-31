## Who may call a model

[Embedded Operator Chat](../chat/SKILL.md) has its own per-app setting. Enabling
it leaves direct access to models unchanged.

A model's turn costs money, so by default only the space's members who may
change the app can ask for one: an entry with `using` from anybody else is
refused like any other write they may not make, and so is their call to
`./api/ai/run`. An app that wants its visitors to ask too says so at the top of
its `vocab.json`:

    { "models": "open", "$defs": { … } }

Then anyone who may write the app may ask, which on an `open` app is anyone with
the link, and every turn they ask for spends the space's budget. Visitors
together may spend 25% of the space's monthly budget; past that, the app tells
them it answers visitors again on the 1st, while its members go on as before. An
owner of the space sets the share with `space_set` and `visitors`, a percent
from 0 to 100. One visitor may ask for 50 model calls per day (UTC), so no one
stranger spends the whole share; past it, the app tells them it answers them
again tomorrow. Someone signed out is counted by their browser, across every
transcript it starts. An owner sets the number with `space_set` and
`visitor_calls`. One visitor's browser may also ask at most once a second,
across all its transcripts: a transcript line sent sooner is refused with status
429, and so is one batch asking in several transcripts. An entry with `notice`
asks for no turn and is not held to it.

Since every line after a `using` asks for a turn, a visitor to an `open` app
writes entries only in transcripts they started; a line in a member's transcript
is refused, whatever `models` says.

The visitor can read their transcript and its replies from the account or
verified browser that started it. Signing in carries forward the browser history
that account claims. App editors do not get access to visitors’ conversations
through their app role. An app can offer a separate way for a visitor to share
what they choose.

A transcript an editor starts is otherwise shared with everyone who reads the
app. To keep one to the person who started it, editors included, put a
[`personal`](https://yaks.app/docs/components.md) component on its row: its
lines and replies are then read by that person alone.
