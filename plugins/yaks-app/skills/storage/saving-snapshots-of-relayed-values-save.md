## Saving snapshots of relayed values: `save`

**`save`** is a query the entity's _stored state_ must match before the server
stores the latest admitted relayed value. It requires `sync: peers` and
`durable: forever`. Declare all three explicitly. The reverse holds too: a
component declared `sync: peers` and `durable: forever` without a `save` is
refused at `app_deploy`. `save` is a query, not a duration and not a timer
measured since the latest movement.

Mossvale uses this declaration for `position` on heroes and wildlife:

```json
{
  "$defs": {
    "position": {
      "component": true,
      "type": "object",
      "sync": "peers",
      "durable": "forever",
      "pace": "100ms",
      "save": ".player (!position.at | .position.at<=\"30s ago\")",
      "properties": {
        "level": { "type": "string", "index": true },
        "x": { "type": "number" },
        "y": { "type": "number" },
        "z": { "type": "number" },
        "at": { "type": "number" }
      }
    }
  }
}
```

The app also declares and stores `player` on each hero. Its moving page writes
`position.at` in milliseconds along with the coordinates:

1. The writing player sees each local move. Other subscribed pages receive
   ordinary movement writes paced to one per `100ms` from that page. Removals
   bypass pacing, and reconnect can replay the current value.
2. A stored hero with no saved `position.at` matches immediately. A hero whose
   saved `position.at` is at least thirty seconds old also matches. The test is
   against the saved timestamp, **not** the incoming timestamp.
3. Until that condition holds, the server holds the latest admitted position,
   replacing it as movement arrives. It rechecks when the time condition can
   hold or a relevant stored change occurs. When eligible, it writes through the
   ordinary graph write boundary.
4. Wildlife has no stored `player`, so it never matches. Its positions are
   relayed but not saved by this query.

When the player disconnects, saving still checks the latest pending position. If
it must wait for the stored timestamp to age, it keeps that pending value for
the retry; disconnect does not force an ineligible save. That pending value is
held in server memory, not a durable queue. A reload can receive a newer value
still held by the relay; the last _saved_ snapshot is its durable fallback, not
a promise of the final animation frame. Saved snapshots survive a server
restart; unsaved movement does not.

Use a timestamp belonging to this component for a component's save interval. An
unrelated write can change `updated.at`, so testing that instead may keep
postponing a position save.
