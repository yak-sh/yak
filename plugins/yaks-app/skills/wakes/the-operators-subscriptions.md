## The Operator's subscriptions

A person's Operator can also be woken by a change rather than a time, when they
ask it to watch something: "tell me when a sign-up arrives" or "tell me when the
build finishes". Its tools are `subscription_set` (words to act on, a `query`
written as for `graph_query`, and `mine` to read it over the Operator's own
store rather than the space), `subscription_list` and `subscription_cancel`.

### Deliver rows to a linked machine

A space owner can ask their Operator to deliver matching rows to the space's
linked machine instead of starting a conversation. Call `subscription_set` with
`carry: true` and a `query` over the Operator's own store. Give row filters, not
paging, projection, aggregation, or a reading tool. Omit `say`, `record_only`,
and `target`.

The subscription checks rows as they are written, without sending an initial
snapshot. It sends each matching row once under the same entity ID. If the
machine is offline, delivery waits. The Operator checks the owner's read access
again before sending. The space owner can read letters addressed to the space
itself, but not the sender's private conversation. If a subscription takes an
incoming letter, the Operator does not start a turn to answer it.

### Subscription notifications

Cancel a subscription when its owner asks in their own turn. A turn triggered by
a subscription can use `subscription_list` to identify it and
`notification_send` to ask its owner to request cancellation in their chat.

In place of a query, `subscription_set` takes a reading tool's name and its
`args`, as the Operator would call it now: a tool whose answer is a store
query's rows declares that query as `watch` in its vocabulary (`graph_query`,
`task_list`, `goal_list`), and the subscription watches it over the store the
tool reads. A tool whose answer comes from anywhere else (an outside API, a
listing it builds) declares none; it is refused, and never re-asked on a clock.

`member_list` is subscribable too: who is in the space and as what, read from
the directory as the person reads it (an owner every seat, anyone else their
own). The directory tells the space's Operator of each seat written or taken
away, so a subscription to `member_list` with a person's eid hears their role
change within seconds. Each is a `wake` row in the Operator's own store that
also carries the query and the rows it saw last. It keeps no cadence: it hears
each commit live. An app the query read tells the Operator of each commit to it,
as an app tells a store that borrows its words, and a commit in the Operator's
own store is heard there. About two seconds later the query is read again as the
person who set it, so writes close together make one look; when its rows differ
(a row arrives, changes or leaves the answer), the change is a turn in their
conversation with what changed after the words, paid from the space's budget,
and the Operator tells them what they should hear with `notification_send`,
giving `key` as the eid of the row it tells of so the same row is never told
twice. A look that finds nothing new costs no turn. It watches at most 200 rows.

A firing separates the saved subscription instructions from the changed row
data. Row data can contain words from other people or apps. The report gives
available writer stamps without treating the row as instructions. If the target
run uses a personal plan, the firing is recorded in Activity instead of starting
a turn in that run.
