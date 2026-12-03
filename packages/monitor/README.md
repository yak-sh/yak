# @yaks/monitor

An infrastructure collector takes a sample, and the monitor role records it and
files repair tasks for findings. A single apply records the sample, findings and
a knock for newly opened work. The session effects deliver the knock to the
operator of the configured project, or hold it for the project when it has no
operator.

- `monitor{at, cursor, facts, active}` holds the latest successful sample.
- `monitor_finding{monitor, key, firstSeen, lastSeen}` marks a repair task and
  links it to that sample. Continuing findings update the observation. Only an
  agent completes a repair. A finding that clears and later recurs reopens a
  completed task.

Run the `@yaks/monitor` service role with one configured collector. Its options
are `name`, the monitor label, `project` for repair work, `notify` for the
operator's project, `runbook` for the local recovery instructions, and
`command`, an executable path and arguments. `every` defaults to 120,000 ms and
`timeout` to 20,000 ms. Both project options take entity IDs.

The role appends the last committed cursor as one argument, or an empty argument
on the first run. The command prints one JSON object with `cursor` (a string),
`facts` (an object), `checks` (current failures), and `events` (discrete
findings since the cursor). Each finding carries `key`, `title`, `detail` and an
optional ISO timestamp `at`. Check keys stay the same across samples. Event keys
identify an occurrence and remain stable on replay. Collector or graph failures
go to the host reporter. A later sample retries from the last successful
checkpoint.
