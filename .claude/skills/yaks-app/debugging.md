# Production debugging and test accounts

## Debugging an app

Use `--space checks --as checks` for platform checks. yak.sh's agent CLI
defaults yaks.app connector calls to that account. Use fixture apps with made-up
data in `checks` and dedicated test accounts for the roles you need
(`end-to-end-checks`). `operator_chat --space checks --as checks` reaches its
Operator. Live reports are investigated through the platform admin's read-only
view. `--as admin` selects the platform's identity for production operations.
Jeff-authenticated connectors write as Jeff. His name belongs on acts he asked
to have recorded as his (M-31958).

- `admin_query` reads a store, and
  `admin_apply` patches, adds or deletes its rows
  through the store's own apply (`check: true` rehearses and keeps nothing). Both go
  through `graph_query` and `graph_apply` with `space` and `app`.
- `admin_errors` reads platform bugs through the independent tracker's signed
  door (every unresolved one; `--since` narrows by last seen). It summarizes
  time to fix; `resolved: true` adds full explanations of past fixes. Every
  unexpected caught failure reports to the tracker with its catch location
  (M-37965); a new platform bug mails the owner through workers/tracker's
  delivery. Beside it on the tasks MCP server (and `yak bug …` under the default
  config), `bug_show` reads one bug by the global id admin_errors lists, with
  its kept occurrences (tags, stack, request), and `bug_resolve` marks it with
  its explanation once its fix is live, as the last step of every fix: `broke`,
  `cause`, `since`, `fix`, `recur`, a commit by a short sha as Git reads it; on
  the CLI a long `--broke`, `--cause` or `--recur` reads a file as `@path`. A
  bug that only stopped is not fixed and stays open; `bug_reopen` takes back
  your own resolution when its cause was never fixed. A bug has one owner, the
  session holding its task's claim or the one that finished it: to disagree with
  another agent's resolution, comment on that task. `bug_archive`
  hides one that needs no fix.
- A tool's refusal is never a bug. Every one a hosted tool gives (the
  connector's, the Operator's, code mode's, and the MCP door's own before any
  tool runs) is heard through @yaks/tools `refused` and kept in the platform
  store as `tool_refusal{tool, source, space, session, release, at}` with its
  `refusal{code}` and its cause as `content{body}`, values taken out
  (refusals.ts). The directory's hourly `yak-refusals` wake counts what no
  report has (`counted{report}`) into one `refusal_report{}`, grouped by tool,
  code and cause, which is its own platform letter to Shep (@yaks/mail/platform-letter
  `toPlatform`), sent by the pool and marked `delivered{at}`. The letter is kept
  as the record; the same firing moves the occurrences a delivered one counted
  into recoverable graph trash once they are 30 days old (`forgotten`). Their
  retained snapshots are never automatically purged.

- `yak admin tail` follows live events. It streams local Wrangler stdout, not
  the MCP door; its account check runs once before the stream, so following logs
  is not app traffic.
- `yak admin throwaway '<command>' [--name <name>]` runs one shell command as a
  test account, `<name>@bot.yak.sh`, and trashes its spaces when it ends.
  `yak
  auth yaks.app --as <address>` keeps a test account across commands; the
  daily sweep trashes its abandoned spaces after seven idle days.
  `yak admin erase <address> --as
  admin@bot.yak.sh` puts its spaces in the
  trash now. A sweep's trashing has no date and is kept. One somebody asked for
  is erased 30 days on, or sooner through the person's confirmation.

- An HTTP handler still awaiting its response after 60 seconds reports to the
  tracker once, with its route and pending named I/O waits
  (`defects-runtime.ts`, `lib/waits.ts`). The request keeps running; a streamed
  response's lifetime after headers is separate. Cloudflare's own record of
  every invocation (outcome, wall and CPU time, the object it ran in) is Workers
  observability, read with the cloudflare-api MCP's `telemetry/query` or
  yak.sh's own token (`secrets-and-connections`); an event's timestamp is when
  the invocation ended. An object's event can outlast its answer by a minute:
  while the object has work under way (its alarm, say), the runtime holds the
  last request's event open until that work ends or another request comes. So
  the directory's `/used` read 44 s and a seats query 21 s while their callers'
  fetch spans took 17 and 629 ms (T-149085, the alarm remaking two releases).
  Before calling an event's wall time a wait, read its caller's fetch span under
  the same `$metadata.traceId`. Calls to a store that wait with 0 ms CPU, ended
  by resets saying "instance is no longer active" or "internal error; reference
  = …", are the runtime stalling that object, not our code. Every app door reads
  its app row from the directory, so a stalled directory hangs the whole
  platform; the tracker's minute probe (packages/tracker/hosted/monitor.ts `PROBES`)
  asks such a door and files a bug.

- The examples to look at live in the `yourname` space (M-37804).
