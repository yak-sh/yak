## Live queries with `subscribe`

    let stop = subscribe('.task.status=open&?doc', (rows) => draw(rows))
    // …later
    stop()

The callback receives the whole row set on its first call and whenever stored or
relayed values change the answer. Rows include the components selected by the
filter. Redraw the list from the callback's current rows with `morph(el, html)`,
which keeps what the person has open and playing.

- Ask for the components you will draw. A subscription's rows carry the
  components its filter names, exactly like a query, so `.task.status=open`
  alone gives you no titles to draw.
- The write can come from any writer: this tab, another tab, the person's phone,
  their agent through an MCP tool call. There is one WebSocket per store, opened
  on the first subscription and shared by every subscription after it. It
  reconnects on its own and re-declares every subscription when it opens, so the
  page needs no code to catch up after a reconnect.
- A row that is deleted, or that stops matching the filter, is removed from the
  set the callback receives. The rest of the set is unchanged.
- `stop()` removes one subscription. The socket stays open while the page has
  another subscription or is publishing a relayed value. Call `stop()` when the
  view it feeds is torn down.
- Use `watch(filter).reduced` for live aggregates such as `.count`.
  `readOnce(filter)` returns an aggregate snapshot.
- Prefer a few broad subscriptions to many narrow ones. A socket keeps its
  subscriptions so they survive hibernation: up to about 2 KB of them on the
  socket itself, and past that in the store's storage, which costs a write each
  time they change. The store queues subscription openings during a burst. On a
  socket that acknowledges frames, small answers are read ahead and sent
  together at the next acknowledgement. Once about 64 KB wait on a socket, or 2
  MB across the store, the next opening waits for that acknowledgement.
- A filter the store cannot serve is thrown where the page's error reporter
  picks it up, and rejects the subscription's `ready` (below), which is the
  place to catch it.
- **The first rows do not wait for the socket.** They come from a query on the
  connection the page already has, and the socket's first frame replaces them,
  so a page that only subscribes is drawn as soon as a query would have drawn
  it. A socket that does not open retries on its own, with exponential backoff.
  Calling `readOnce` with the same filter before subscribing only sends the
  store the same request twice.
- **`ready` resolves with the live client's first rows.** Use it when a page
  needs the local graph ready for edits. The callback can draw an HTTP snapshot
  sooner. A filter refusal rejects `ready`.

      let open = subscribe('.task.status=open&?doc', draw)
      let [who, tasks] = await Promise.all([me(), open.ready])

  Several filters subscribed at the same time load in one round trip, and
  filters combined into one filter load in one request: `(.task|.comment)&?doc`
  ([Performance](../speed/SKILL.md)).

### Synchronized server time

For shared deadlines, use `link.now()` on a Sync from `@yaks/sync`, or
`client.wire.now()` on an `@yaks/client` configured with a server URL. It
returns epoch milliseconds on the app store's clock, calibrated over the same
`./api/ws` socket the client already uses. No extra HTTP request or `Date`
header is needed, and the host's `@yaks/api` server speaks the same protocol.

The first call starts calibration; before a reply it returns local time.
Thereafter each call is a local read of the estimated store time. Measured round
trips refine the offset (excluding server work, preferring low-delay samples).
While offline it keeps the last offset and resamples on reconnect. Call the
client's `close()` when finished to stop its socket and clock probes.
Corrections can move time forward or backward; use a local monotonic timer for
elapsed durations, and this clock for agreed epoch deadlines. Network asymmetry
still limits precision; it is not an authority for enforcing rules.
