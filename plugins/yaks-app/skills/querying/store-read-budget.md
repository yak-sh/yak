## Store read budget

A hosted app Store allows **12 MiB (12,582,912 bytes)** of estimated read memory
per request, with **24 MiB** shared across overlapping reads. The browser and
`yak admin query` use the same Store budget when they read that app.
`yak graph
query` against a local graph reads from local storage with its own
limits.

The Store charges for the rows it materializes and the memory used to prepare
the answer. The estimate includes copies and JSON escaping. A window of 5,000
IDs can fit with `.fields=entity` while the same window of whole components
exceeds the budget. When a stored listing or subscription can be split at an
entity cursor, the Store retries it in smaller windows and assembles the
requested result in order: its `.limit` rows, or every match when it has none.
The assembled answer also has a 12 MiB budget. Ranked searches, aggregates,
projections that follow references, and `live=1` snapshots that read held peer
values use their own query semantics and can require a narrower query.

A budget refusal gives the budget and the estimated bytes charged when the read
stopped. Use the suggested `.limit`, or select only the properties you draw with
`.fields`. To fetch the next page, keep the same filter, fields, and order and
add `.after` using the last row's `entity.eid`.

    let q = '.recipe&.fields=recipe.serves&.order=recipe.serves&.limit=50'
    let page = await readOnce(q)
    let last = page.at(-1)?.entity.eid
    let next = page.length === 50 ? await readOnce(`${q}&.after=${last}`) : []

When `graph_query` meets the budget it answers the first rows that fit, then a
row whose `entity.eid` is `$said`. Its `content.body` says the answer is partial
and gives the call that reads on, and its `$page.after` is the cursor. An answer
with no `$page` was not cut by the budget. `yak admin query` follows the cursor
and prints every row.
