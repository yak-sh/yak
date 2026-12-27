# T-11489 live journal prune

Do not open the live journal for this task or take the pool lock until S-26787
explicitly hands over the disk pool and live write window. Do not overlap
backup, output aging, or another maintenance job that can remove or rewrite
these journal rows. For December 27, 2026 the backup starts at 05:40 UTC; stop
the work by 05:35 UTC, with time to stop safely and report. If resuming later,
agree the new window first. Do not vacuum the live database.

## What the archive holds

The archive has every change and field row the prune deletes. It keeps the
recorded values: call arguments, transcript text, references, and the addresses
of packed text. It leaves out command output, which T-11507 deletes:
`result.value`, `output.value` and `output.images`, with any address they hold.
A field nobody has classified is left out too, but counted by name. It does not
hold the packed text itself, only the address.

A credential inside a kept value is replaced with `[redacted]`: provider keys,
JWTs, bearer and basic values, whole private-key blocks, and values assigned to
a name such as `token` or `password`. The rest of the value stays, and so do
vault handles. `bin/journal-prune-redact.ts` has the rules, which take too much
rather than too little.

## Export and pilot

Run these from a checkout with its dependencies installed, which
`deno task check:types` does.

1. Use the real live graph path, not the tracker or a backup. Hold the pool lock
   for the handoff's window. Check the free-space floor from the handoff (the
   rehearsal used 50 GiB). Use `~/.yak/scratch/t11489` (mode 0700, `umask 077`)
   as the work directory. It is on the root disk. `/mnt/yak-bulk` and
   `/mnt/yak-copies` are both on the `nvme-mirror` pool, so the archive does not
   go there; `findmnt -T` shows a path's disk. Record `df -PB1`, `stat` for the
   database, WAL and SHM (both apparent size and allocated blocks), and SQLite
   `page_count`, `page_size`, and `freelist_count`. Used SQLite pages are
   `page_count - freelist_count`. Use read-only SQLite for this accounting.
2. With `set -o pipefail`, export to a temporary filename:

   ```sh
   nice -n 10 ionice -c2 -n7 deno run -A bin/journal-prune-export.ts export "$db" \
     | zstd -q -T1 -o "$work/archive.partial"
   mv "$work/archive.partial" "$work/journal.ndjson.zst"
   ```

   Export holds a read snapshot. Monitor free space, WAL growth and normal
   service latency during reads and writes; stop if the pool floor or service is
   threatened. A failed export is not resumable; discard the partial file.
3. Run `deno run -A bin/journal-prune-r2.ts check "$work/journal.ndjson.zst"`.
   Its full decompression validates metadata, omitted output, ordered change IDs
   and counts. Use its `through` (change ID) and `tx` (transaction ID) for the
   rest of the run. Run
   `deno run -A bin/journal-prune-export.ts inventory "$db"
   "$through" "$tx"`
   (one shell command), save the JSON and compare its six `counts` pairs exactly
   to `check`. Keep the non-target totals in `kept` and `keptFields`, and the
   `tx` count, as the baseline. If anything disagrees, do not upload or prune;
   resolve it in the coordinated window.

   Then read `named` in the same answer: every field by name with its count, and
   `omitted` where its value was left out. `output` is command output. `unknown`
   is a field no list in `bin/journal-prune-export.ts` names, with its longest
   value's length. Record the unknown names and counts on T-11489. For each one,
   find out what it holds, add it to `kept` or `output` there, and export again.
   If you cannot tell, say so on T-11489 and do not delete until that is
   answered. `redacted` counts what the export replaced, by field and kind;
   record it, never a value. `credentials` counts what the same rules still
   find, and must be `{}`: `put` refuses an archive where it is not.
4. Run `deno run -A bin/journal-prune-r2.ts put "$work/journal.ndjson.zst"`.
   This validates the local file again, uploads to the private backup bucket
   outside `snapshots/`, then downloads all compressed bytes and compares size
   and SHA-256. Record the object address, compressed byte size, SHA-256,
   boundaries and exact counts on T-11489 **before** deleting anything. Only
   archive metadata, never the actual bytes or credentials, belongs in logs.
5. Run the one-change live pilot (for example, `cutoff=2026-12-27T05:35:00Z` in
   this window):

   ```sh
   nice -n 10 ionice -c2 -n7 deno run -A bin/journal-prune.ts pilot \
     "$db" "$through" "$tx" "$cutoff"
   ```

   Save its log. Confirm exactly one change and its expected fields were removed
   (use the first change record's field count, not its values), a committed
   marker was reported, the lock stayed at or below two seconds, and the serving
   graph is healthy. Do not continue after any failed check.

## Prune and reconciliation

1. Run the same command with `prune` instead of `pilot` and save its log. An
   over-two-second lock stops after the committed batch. If stopped, report the
   lock/marker to T-11296 before deciding when to resume. Resume against the
   original verified archive with the same bounds; do not replace it with an
   export of what remains. A later journal transaction is not in this export,
   even if it gets a reused change ID. The prune should leave those later
   transactions alone.
2. Run the same bounded inventory again. Verify zero target rows, unchanged
   non-target change counts per recorded component, unchanged non-target field
   count, and unchanged `journal_tx` count through its bound. Sum measured
   deletions across the pilot and every prune invocation, and reconcile them to
   the archive's counts. Verify the marker is gone and repeat the same bounded
   prune to confirm it performs zero write transactions. Check live graph health
   without an uncoordinated full live scan.
3. Record file sizes, disk use, occupied SQLite pages, lock times, deletion
   counts and preservation results on T-11489 and T-11296. Only after the live
   deletion checks pass remove the single unredacted rehearsal export at
   `/mnt/yak-bulk/graph/t11487/journal-prune-rehearsal.ndjson.zst`. Do not touch
   either rehearsal baseline or R2 snapshots. Remove the local staging archive
   after preserving the R2 receipt, release the pool and say so on T-11296.
   Remove these one-time scripts from main after the live run.
