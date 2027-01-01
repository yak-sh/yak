## Files

A sandbox sleeps after one minute of inactivity once its processes have
finished. Before shutdown, the platform retains a snapshot of its changed files
and restores them when the sandbox wakes. Files in `/tmp` and package managers'
download caches (apt, npm, pip, Deno, Go and Cargo) are left out and refill when
needed, so keep work in `/workspace`. A snapshot usually sends only the files
that changed since the last one, each of them whole. The more a sandbox holds,
the longer waking takes. The latest snapshot does not expire. The one before it
is kept too, and a new snapshot deletes any older. Processes stop at shutdown.

A sandbox tool waits up to 40 seconds for its answer. When one reports that its
call is still in progress, call `result_wait` with the `result_handle` it gave,
at once: it waits for the answer the same way. When the platform's containers
are all busy, a new sandbox waits for a slot before running the command. If they
stay busy, try the same call again shortly. When `sandbox_shell` returns a
process ID for a running command, use `sandbox_wait` or `sandbox_stop` with that
ID.

`sandbox_ship` copies files into an app independently, so the app serves them
without waking the sandbox.
