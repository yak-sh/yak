---
name: testing
description: >
  Use whenever writing, changing, running, narrowing or debugging tests,
  doctests, examples or benchmarks, investigating failed/slow runs, or choosing
  checks before landing. Covers @yaks/testing and deno task test with dependency
  selection. Manual proof is end-to-end-checks; observation is
  platform-visualize.
---

# Testing

A test is how a change earns trust in seconds instead of in review. It checks
what the code does through an interface: it calls a function, a tool or an HTTP
door with inputs and checks what comes back or what it wrote (M-39441). So it
fails only when the code is wrong, or when an interface changed on purpose.

The pull is always to check more than that. A test that pins which tools a list
shows, which components a shared vocabulary declares, a constant, generated SQL
text or a sentence of prose restates a decision the code already states, and
goes red every time someone makes a better one. A schema door returning every
component and kind in the vocabulary supplied to it is behavior: compare its
answer to that input, so an omitted or invented word fails the test. A
test that polices how agents work is, in the owner's words, "a persona prompt
wearing test's clothes" (M-37840): a rule for agents belongs in the persona, and
a test checks what the product does for a person. His warning, verbatim: "y'all
would test/gate/lint yourselves into a straitjacket if i left you alone". What
earns a place is behavior someone depends on, checked where it shows.

The posture is a quick, light suite you run without thinking: most tests near 1
ms, each package checked where it lives, a red test treated as news. And a test
runs in the process that asked for it. The box's four cores are shared by every
agent working; when about eight of them each ran gates, tests, probe servers and
Chrome, the load reached 11.7 and the owner stopped them all. His words,
2026-10-23 (M-132169, 18bc9a78): "tests and benchmarks should be starting zero
other processes", and of a benchmark driving a separate server, "that's the
heavyness i'm talking about. never do that!"

The cure for a test that keeps catching one kind of breakage is not another
check but code that can't break that way: "if we have problems with our code not
running on certain platforms, the systematic fix is to _remove the code's
ability to see the platform_" (15ce9bf9). He would rather recover than gate
(M-37965): main's CI reports failures after the push, the tracker reports what
breaks live, and a failure is fixed forward.

Run `deno task test` without paths on your finished change, then land with
`yak land`. Changed tests and examples always enter selection. So does the
test file beside a changed module (`a_test.ts` beside `a.ts`), whatever it
costs. When a test
file's setup stays the same, the run can select individual added or edited
cases along with cases naming changed source, and is charged for those cases
and its load alone. Direct consumers come next,
including tests naming edited declarations through re-exports and tests reading
a changed fixture, then farther ones, declaration matches and changed packages
first. The command also checks the changed files. It has a deadline and ends
within ten seconds: what it did not reach, tests and type checks alike, it
counts and leaves to CI. A last line of
`INCOMPLETE` means it had no time for some of the change's own tests, examples,
types or lint, or for any test (one Worker test file can take
seconds to load on a busy box). Its exit
code is still 0, so read that line and run the command it gives:
`deno task test --own` runs the change's own tests, examples and source checks
with no deadline and none of its consumers. A package-only run can miss
a consumer outside that package. Main's CI runs every test the push
reaches after the push, with no budget (`deno task test --reached`), and the
closing line counts the consumers left to it. There is no
pre-land gate. A check or landing wait must take less
than ten seconds; a multi-minute command is a problem to remove, not a ritual to
repeat. Main's CI runs after the push and files a bug when it goes red. Nobody
waits for CI or a deploy before calling the work done.

There is no Chrome or Chromium on this box and there are no browser tests. Check
page behavior in process with a linkedom document in Deno, and terminal behavior
with @yaks/tui's `lay`. A behavior that requires Chrome has no place in this
test runner or CI.

This is the automated half of finishing a change; `end-to-end-checks` is the
half done by hand, in your own process, and `platform-visualize` observes what
ran, which is not an assertion.

## Writing one

A test imports the package module that decides the behavior, hands it plain
data, and reads what comes back. It never imports workers/yak, never boots a
kernel, and builds nothing on disk. Where a behavior can't be checked that way,
the code changes: the decision moves into its package's module and takes what it
needs as arguments (M-39503, M-17).

The owner, verbatim: "the whole suite should run in like a second"
(#640e21a809), and "Cutting tests short is not a valid way to keep them fast"
(M-685). What a file loads and builds is what makes it slow. Measured on the box
under load:

| Checked | Through workers/yak | In its package |
| --- | --- | --- |
| What a deploy does to an app's words | a kernel file deploying an app twice: 39 s, 3,473 modules | `storesOf` handed only the vocabularies a case concerns (packages/store/store-words_test.ts): 0.87 s, 690 modules |
| Importing the Operator's store over memory | 2.2 to 2.9 s, 3,839 modules | `@yaks/operator/testing`: 0.86 s, 1,599 modules |

A module of workers/yak can lead to the whole Worker's config, so a test that
imports one loads hundreds of packages and is selected by changes nowhere near
what it checks. A package's fixture is much lighter and still a whole store: it
is for behavior that is rows written and read, and a function that takes values
needs none.

- @yaks/testing declares and checks: `test(name, fn, {tags})`, or
  `suite(name, ({it, equal}) => …)`; `equal`, `ok`, `match` (partial),
  `throws`; `clock` for controlling time (packages/testing/README.md). A
  `*_test.ts` file sits beside its subject.
- A small example beside the code is often the whole test: a `///` doctest
  line in the module, or a fenced `ts` block in a README or doc comment. Both
  run on the deno platform; a block marked `ts ignore` does not. An example's
  setup is timed against the budget like a test: keep it small, and put
  costly fixtures in test files.
- Behavior that is rows runs over @yaks/ram or `:memory:`: that graph is a
  value, not a boot. When RAM lacks something a test needs, @yaks/ram gets it
  (M-39498).
- A test starts no process: no `deno` or `yak` child, no `git`, no server, no
  browser. Code that starts one, or reads and writes files, takes that at a
  small generic boundary (M-39503), and the test hands it one in memory, the way
  packages/cli/restart_test.ts hands `restart()` a `run` that never reaches
  systemd. Payments are the same: check the decision through the payment
  interface with controlled responses; tests never charge a sandbox or obtain
  credentials.
- A case times only the act it checks. Build its values, graph or store when the
  file loads (top-level `await`), one fixture per case that writes to it, and
  give each behavior a case of its own. A case that builds a graph, seeds it,
  then writes three times to check three things sits near 1 ms, and a loaded
  runner pushes it over. Setup that every case repeats adds up: a file of 50
  cases that each built a directory and a SQLite store took 31 s, 2 s of it
  loading.
- Time is an input a test controls. Inject @yaks/testing's `clock()` at the
  subject's timer boundary and `await time.advance(ms)` to run due callbacks; no
  timer delay or polling is needed to check expiry, retries or windows. Code
  that reads the time or sets a timer takes a `Clock` (@yaks/fp: `now`, `after`,
  the runtime's `system` by default); when it lacks one, give it one. Never fake
  the runtime's clock or timers (`FakeTime`, a `stub` of `setTimeout` or
  `Date.now`, an assignment to either): every file in a run shares one runtime,
  and a faked global counts, moves and swallows timers other files started, so a
  verdict depends on what ran before it. A module's exported setting a test
  assigns (a default wait, a pause) is shared the same way; the code takes it as
  an argument instead, as @yaks/durable-object's `retried` takes its `wait`.
  Await asynchronous work's completion directly. `tick` and `until` belong where
  an integration depends on the runtime itself progressing, rather than to tests
  of time behavior.
- Tests run React's production build, where React has no `act`. Drive a
  React view with @yaks/react/testing's `act` and await it: it resolves once
  the renders and effects it started have finished.
- A helper that stands in for a door behaves like the door. One that skips a
  header or a check the door sends lets the test pass where production fails: a
  store called without its access-mode header once read every app as public.
- A batching test establishes that its inputs arrived before the work starts;
  nearby calls alone do not establish that ordering. Await their intake and,
  for the effects pool, use `fx.work(g, undefined, { passes: 1 })` to settle
  that intake batch before draining the work it owes. A fixture's sockets and
  timers belong in `cleanup()`, so a failed assertion closes them too: a stray
  timeout can otherwise fail whichever later test is running when it fires.
- An optional driver method changes which path existing helpers choose.
  @yaks/sql's `run` returns an affected count; `query` executes commands too.
  Follow counted writes and resultless batches through their consumers: fewer
  billed rows can still mean twice as many engine operations. The Store's
  bounded-delete and storage-failure tests check the operation budget and the
  waiting writer's answer through the storage interface.

Whether the Worker's doors reach the functions is the one question that needs a
kernel, and D-532 gives it one file that boots once. workers/yak holds other
kernel files, which T-11178 moves to package functions; don't add one. In the
ones there, `kernel()` and `fresh()` from probe.ts compose in-memory kernels.
Tests on a shared kernel keep apart through their own fixture accounts, spaces
and hostnames. A test kernel's `CLOCK` (testing.ts `kernelTime`) passes a
retry's pause at once: code that retries waits through @yaks/fp `pause` on its
clock, never a bare sleep, and a test of the pauses hands its own `clock()`. A
kernel answers without a network hop, so work a request leaves running (a
deploy's post-commit effects) has not happened when the answer arrives: await
`k.settled()` before checking it. Worker tests import browser modules from
source; the in-process `ASSETS` binding reads the source files and fixture bytes
the test supplies, and Workers Builds makes the deployment bundles.

## Seeing it fail

A test that passes either way restates the code. The proof is watching it catch
the bug: take the fix out (`git apply -R` a patch of your source diff kept in
`.scratch/`, or break the code on purpose), run the test, see it fail, put the
fix back, and say so in the report. One stash list serves every worktree, so a
patch is what stays yours. Breaking the code several ways and seeing each caught
is the same proof, stronger.

## Running

`deno task test` with no paths uses the dependency graph to select tests and
doctests the branch and working changes reach, including consumers, the nearest
first and the rest of them left to main's CI (`--all` runs them here). It applies
formatting to changed files and lints them. It reads the public API of each
package the change touches as JSR does, so an export without its declared type
fails the run (bin/slow-types.ts, a fraction of a second). A changed
package.json has the packages checked for a dependency loop
(bin/package-loops.ts). The publish dry run of every package is main's CI's
(`deno task check:publish`).
Beside the tests it checks the types of source and doc comments the
change reaches: each changed module first, then direct importers (including
type-only imports) and transitive importers within its package, stopping at a
module composing a whole platform. It takes on the changed modules and up to 40
in all, and names those it left to CI. When every edit is inside a function body with
an explicit return type, the changed modules and host entries still get
checked and their callers keep the same types. `deno task check:types` runs
the source checks alone: it exits 1 for a type error, and 2 with an `INCOMPLETE`
line naming the modules it did not reach, which is not a pass.
`deno task check:types <files>` has no deadline. Where a change retypes
declarations, it and a run with no paths check the modules naming them, or
naming a declaration whose signature says them (bin/check-names.ts), rather than
every importer; where no name says what moved (a change to `export *` or to a
global), the importers. A few such modules, and files whose types are as at the
base (unchanged, or edited only inside bodies of functions with declared return
types), are checked here, in seconds. That is the one
type check: never run `deno check`, or `deno test` and `deno bench` without
`--no-check`. Those run Deno's own checker, which took 115 s and 2.2 GB for six
Worker files in a fresh worktree, where `check:types` took 13 s and 0.8 GB at
most per process.
TypeScript's native compiler (tsgo) resolves the complete program through Deno,
then checks diagnostics only in those sources; dependencies supply their full
inferred types without checking their unrelated bodies. A changed module that a
Worker or a browser page loads is checked under that host's globals too, where
`Response.json()` answers unknown and the browser's language is ES2023; its
importers are left to CI there. A selected `conform.ts` beside a `workers.json` is checked in a
separate program under Cloudflare's Workers types, where `cloudflare:workers`
is typed. Tests and examples run untyped, so a type error fails the run there.
Main's CI checks every module after the push (`deno task check:types --all`). Markdown
examples and custom `///` doctests run through the example runner. Package
compiler libraries can differ from the Deno runtime these examples use.
Cached passing dependencies can narrow execution further.

A run with no paths, and `deno task check:types` with none, runs in your
checkout's own computer: it is over in the time a run elsewhere takes to start.
A run naming paths, tags or `--all` goes from the box to yak-run-1, a GCE VM (the clone's `git config
yak.machine`, bin/elsewhere.ts): your checkout as it stands is copied there, the
run's output streams back, and its exit code is yours. Changed files are still
formatted in your checkout, and `pnpm-lock.yaml` is brought up to its manifests
there, so a new dependency installs on the VM. Runs use the runner slice's
measured memory headroom and reserve room for recent starts.
A scoped run can reuse one warm worktree under a lock held for the command's
lifetime. A concurrent run gets its own worktree immediately. Each checkout
has its own Deno compiler caches and shares dependency downloads. Where the
VM cannot be reached the run goes on
here, having said why. `YAK_MACHINE= deno task test` runs here on purpose.
While the run works on the VM your own process sits
near 0% CPU; that is not a hang.

While iterating, name a source file to run its tests and every test depending
on it, selected as a no-path run selects from a change to it:

```sh
deno task test workers/yak/<file>.ts
```

A test file or a directory named runs just that:

```sh
deno task test packages/<name>
deno task test workers/yak/<file>_test.ts
```

A test file, a directory or `--tag=<tag>` deliberately narrows coverage; it is
useful for debugging, but does not establish that consumers elsewhere passed.
A whole directory is not a quick check: `workers/yak` is over 600 files and
about ten minutes in one runtime. A run expected to take a minute or more
says so as it starts; stop it and run what your change reaches instead.
Finish with the no-path
command so dependency selection covers the change. There is no separate landing
run or gate. When landing rebases onto new work that changed none of your
files, it lands in the same call and main's CI covers the combination. When it
returns naming a file both sides changed, rerun the tests and land again.

The dependency key comes from the module graph and recorded reads
(packages/testing/deps.ts, choose.ts and reads.ts). A pass record is shared
across checkouts under `~/.cache/yak`. "Unchanged since they passed" describes
that cache; it is not a new pass. Keep dependencies visible through imports or
Deno reads so selection includes the consumers a change can break. A test that
loads modules through an injected boundary can supply statically imported
modules there; their dependencies then remain visible before the first run.

The runner reports failures and one closing result line. A run past a minute
says how many tests have completed each minute. It names the active step
after 10 seconds without progress. By default the watchdog gives a test or
cleanup 15 seconds of its own time and a load 30 seconds. Both have a
60-second wall-clock backstop.
`--verbose` expands the output when diagnosing a failure. Piping a run eats its exit code: read
`${pipestatus[1]}` before acting. Budget behavior belongs to
bin/test-budget.ts and bench/test-budget.json; avoid copying its implementation
into a test or adding a timing assertion beside it.

To catch a flake, run the test again and again through `deno task test
<file>`, one or two at a time. A bare `deno test` type-checks its whole module
graph first, about half a gigabyte for one sqlite test, so dozens at once take
the box's memory: 48 of them reached 15 GB. A session has 6 GB (bin/limits),
and past that its largest process is killed.

Tests run in Deno, in process. The deno and terminal document environments
keep page globals separate from the terminal document. There is no browser,
workerd or slow platform tier, locally or in CI. Page behavior mounts on a
linkedom document; terminal behavior uses @yaks/tui's `lay`, without a tty. A
test makes no network call. Platform behavior belongs at the small generic
effect boundary; check our decisions by handing that boundary controlled
inputs. For live platform checks, `end-to-end-checks` covers dedicated test
accounts and fixture apps in `checks`.

Every file of a platform shares one runtime, and so does whatever a module
installs as it loads: defects-runtime.ts installs the Worker's fault reporter
for every file after it. A test hears a failure through a door it installs
itself (@yaks/api's `faults()`), never through the console.

A red CI run is recovery work: read its log, fix the cause and land the fix.
CI runs after a push; no agent waits for it or a deploy to finish work.

## A red test that isn't yours

It's still a bug, and news worth having. See whether main fails the same way
(`deno task test <path>` in a worktree at main's head), find the commit that
broke it, and fix it or send it to the agent that landed it, with a task if
neither happens now. A landing on top of red says so, so nobody mistakes it for
green.

When this skill is wrong or missing something, fix it in the same change.
