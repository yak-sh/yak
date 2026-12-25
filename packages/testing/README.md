# @yaks/testing

Declare tests, check their results, and run test modules and examples in one
runtime. The runner skips files whose dependencies have not changed since they
passed.

An **assertion** checks a value and throws when it does not meet the
expectation. A **test** is a named function that fails by throwing or rejecting.
A **test module** is a file named `*_test.ts` (also `.js`, `.tsx`, `.jsx`,
`.mts`, `.mjs`, `.cts` or `.cjs`) that declares tests. A **suite** groups tests
under one name and supplies assertions to its body. A **tag** is a string used
to select tests, such as `'math'`.

An **example** is code in a Markdown fence, a module's doc comment fence, or a
module's doctest. A **doctest** is a `///` line that checks an expression or
declares a statement shared by the module's doctests. A **page** is a Markdown
file or a module containing examples. The **runner** is `@yaks/testing/main`: it
loads test modules and pages and runs their tests in one runtime.

## A complete test module

A module declares behavior through `test` or `suite`. The suite's clauses
inherit its tag; `it.skip` declares a skipped test.

```ts
import { equal, suite, test } from '@yaks/testing'

test('two and two', () => equal(2 + 2, 4), { tags: ['math'] })
suite('sum', ({ it, equal }) => {
  it('adds', () => equal([1, 2].reduce((a, b) => a + b, 0), 3))
  it.skip('later', () => {
    throw new Error('skipped')
  })
}, { tags: ['math'] })
```

From this repository, `deno task test` selects tests through the dependency
graph and recorded reads. It keeps changed tests, down to individual cases where
the file's setup is unchanged, then direct consumers and farther ones, nearest
first, within four seconds or what selection leaves of the deadline, whichever
is less. The no-paths run has a deadline under ten seconds, including dependency
setup and selection. The change's own tests run first, the cheapest first. When
the deadline leaves any of the change's own unchecked, the last line says
`INCOMPLETE`, what was left, and the command that runs just that with no
deadline, `deno task test --own`. Main's CI runs every test the push reaches,
with no budget (`--reached`), on six runtimes at once (`--jobs=6`), each taking
the next Deno file as it comes free; a run elsewhere keeps one, so it takes one
of a shared box's cores. The closing line counts deferred files. It applies
formatting to changed files, lints changed code, checks the public API of each
changed package for slow types, and checks the types of the modules a change
reaches, those changed, those importing one, and those of their package
importing one however far, with their doc comment examples
(`deno task
check:types` alone, which exits 2 when its deadline left any
unchecked). The changed modules come first, and the run names the others it left
to main's CI. Paths and tags narrow a run while iterating; the finished change
uses the no-path command to include its consumers. Tests run in process; page
behavior uses linkedom, and terminal behavior uses @yaks/tui's `lay`. There are
no browser tests or slow platform tier.

## Testing a function with plain data

A test imports the module that decides a behavior, hands it plain data, and
reads what comes back. It starts no process or server, builds nothing on disk,
and boots no platform. Where a behavior can't be checked that way, the code
changes: the decision moves into a function that takes what it needs as
arguments, including whatever would reach the network, a file or the clock, and
the test hands it one in memory.

```ts
import { equal, throws } from '@yaks/testing'

// In a module beside the test. `send` is whatever reaches the platform.
let greet = async (name: string, send: (text: string) => Promise<void>) => {
  if (!name.trim()) throw new Error('say who to greet')
  await send(`Hello, ${name.trim()}`)
}

let sent: string[] = []
let send = async (text: string) => void sent.push(text)
await greet(' Ada ', send)
equal(sent, ['Hello, Ada'])
await throws(() => greet('  ', send), 'say who')
```

The difference is in what a test loads and builds. Measured in this repository
on what a deploy does to an app's vocabulary: a test file that boots the whole
platform and deploys an app twice takes 39 s and loads 3,473 modules. A test
file that calls the function deciding it, with only the vocabularies each case
concerns, takes 0.87 s and loads 690.

## Exports

| Export                   | Provides                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@yaks/testing`          | `test`, `suite`, `equal`, `ok`, `match`, `throws`, `tick`, `until`, `typist`, `clock`, `own`, `waits`; types `Test`, `Options`, `It`, `Spec`, `Wait`, `Clock`, `Looks`   |
| `@yaks/testing/own`      | `own`, `waits`, `held`, `started`: a process's own time, for a coordinator that imports no tests                                                                         |
| `@yaks/testing/find`     | `tested`, `paged`, `walk`, `examples`, `find`                                                                                                                            |
| `@yaks/testing/examples` | `fences`, `doctests`, `typed`, `exported`, `declared`: a page's examples, compiled to run as tests or to type-check                                                      |
| `@yaks/testing/choose`   | `choose`: which of a run's files run, and each one's key                                                                                                                 |
| `@yaks/testing/deps`     | `survey`, `key`, `shared`, `proof`, `seal`, `digest`, `named`, `graph`, `remembered`; the pass record: `passed`, `remember`, `forget`, `recall`, `note`, `took`, `tally` |
| `@yaks/testing/reads`    | `observe`, `path`: file reads and modules asked for, seen at their boundaries                                                                                            |
| `@yaks/testing/matrix`   | `matrix` declares the same cases for named fixtures                                                                                                                      |
| `@yaks/testing/main`     | The Deno runner entry point                                                                                                                                              |

## Declaring tests

`test(name, body, { tags, skip })` declares a test. `suite(name, body, options)`
passes `it` and the assertions to its body. Each clause's name starts with the
suite's name, its tags combine with the suite's tags, and either one's `skip`
skips the clause. If a suite's body throws while declaring tests, it declares a
failing test instead.

`await matrix(variants, declare)` from `@yaks/testing/matrix` runs the
declaration once for each variant name. The declaration receives that name and a
`test` function that appends it to the test name. It can prepare a fixture
asynchronously before declaring its cases. If setup fails, that variant reports
the error and the remaining variants still run.

`cleanup(done)` asks for `done` once the running test ends, last asked first,
inside the test's time: a fixture that opens something closes it there, and
nothing it left running reaches the next test. A cleanup that throws fails the
test. Asked outside a test, it is the file's.

`afterAll(done)` asks for `done` once the file the runner loaded has run its
tests, whichever of them asks. A runtime keeps every module it loads and
everything they hold, so what a file opens for all its tests (a shared kernel,
say) closes there, rather than living on beside every file loaded after. The
file's end runs as one more test of it, `<path> ends`, said only when it fails.

`kept(done)` asks for `done` once the runtime needs back the memory it holds
(past `--full`), or else once its files have run, rather than once the file that
asked ends: a fixture that costs more to make than to keep, such as a kernel,
serves every file loaded after it until then. It ends as one more test of the
file that asked last, `<path> releases`, said only when it fails.

The runner also collects tests declared with `Deno.test` and its `ignore` and
`only`, and runs them as it does `test`'s. `only` does not narrow a run.

Outside the runner, declarations register with `Deno.test` when it is available.
In a runtime without `Deno.test`, declarations need the runner's collection
mechanism to be executed.

## Assertions

An **assertion** checks a value and throws when it does not meet the
expectation. `equal` checks deep equality, `ok` checks truthiness, and `match`
checks a partial pattern. Each returns the checked value. `throws` awaits a
function, checks that it throws or rejects, and returns the error. Its optional
message is a substring or a regular expression.

```ts
import { equal, match, ok, throws } from '@yaks/testing'

equal({ values: [1, 2] }, { values: [1, 2] })
equal(ok([1, 2].find((n) => n == 2)), 2)
let person = { name: 'Ada', tags: ['a', 'b'], born: new Date(0) }
equal(match(person, { name: /^A/, tags: ['a'], born: Date }), person)
let error = await throws(async () => {
  throw new Error('unclosed quote')
}, /quote/)
match(error, Error)
```

A `match` pattern checks the keys it names and array items at their indices.
Regular expressions check a value's text; classes check instances. Empty objects
and arrays require empty values. Other values, including class instances and
arrow functions, compare by deep equality.

A linkedom node inspects as its markup. `assertEquals` from `@std/assert`
formats a value with `Deno.inspect`, which would otherwise walk the node's
document; a failure shows the markup and returns at once.

## Waiting

`tick` yields one macrotask. `until` polls a function until its return value is
truthy, then returns that value; a rejected or thrown error propagates. It
accepts `timeout` (default 2000 ms), `poll` (default 5 ms), a `label` for the
timeout error, and the `clock` it keeps both by: by default the test's own time
(below) and the runtime's timers, or a test's own (see
[Controlling time](#controlling-time)). A label function is evaluated when the
timeout occurs.

```ts
import { equal, throws, tick, until } from '@yaks/testing'

let ready = ''
setTimeout(() => ready = 'ready')
await tick()
equal(await until(() => ready, { label: 'ready' }), 'ready')
let attempts = 0
await throws(() =>
  until(() => ++attempts && false, {
    timeout: 0,
    label: () => `${attempts} attempts`,
  }), '1 attempts')
```

A timeout counts the test's **own time**: the wall clock less what the box kept
the test's runtime, and every process it started, waiting for a CPU. `own(pid)`
is that clock for a process and every process it started (this one by default),
read from Linux's /proc; elsewhere it is the wall clock. A wait on something
that hangs (a server that never answers, a child that stopped) waits for no CPU,
so its own time keeps the wall clock's pace and the wait still fails; one only
slowed by a busy box is given the time it would have taken alone. Between two
looks, the box held the processes at least as long as their most-held thread
waited, and that is what each look takes off. The first look is 250 ms into a
wait (`every`) and the span before it counts whole, so a wait that ends sooner
costs nothing. `waits(pid)` is what a look reads: each thread's wait so far, in
ms.

```ts
import { equal, own } from '@yaks/testing'

// What a thread has waited at each look, and the wall clock at each reading.
let looks = [new Map([['main', 0]]), new Map([['main', 30]])]
let times = [0, 0, 100]
let now = own(Deno.pid, {
  every: 0,
  look: () => looks.shift()!,
  time: () => times.shift()!,
})
equal(now(), 0) // the first look
equal(now(), 70) // 100 ms passed, 30 of them waiting for a CPU
```

## Typing in a field

`typist(field)` keeps an input's or textarea's caret as a browser does, on a DOM
that keeps none (linkedom): a value a script puts in moves the caret to the end,
and `type` goes in at the caret and fires `input` for each character. `at` moves
the caret or selects, and `compose` and `end` type as an input method does. A
component that moves the caret when it should not fails here as it would in a
browser.

## Examples beside the code

Fenced `ts` blocks in Markdown and doc comments run as tests. The runner also
accepts `tsx`, `js`, `jsx`, `mjs`, `mts`, `typescript` and `javascript` fences.
A fence marked `ignore` is skipped. In a module's doc comment, its exports are
available without imports.

A doctest's `->` checks equality, `~>` awaits its input and checks a partial
pattern, and `throws` checks an error message. A line without an operator is a
shared statement. A line indented past the first continues that doctest; `// /`
skips a doctest.

`doctests` and `fences` from `@yaks/testing/examples` read a module's source the
way the runner does. Here are the three doctest checks, a shared statement and a
doc comment fence:

````ts
import { equal } from '@yaks/testing'
import { doctests, fences } from '@yaks/testing/examples'

let source = [
  '/// let n = 2',
  '/// twice(n) -> 4',
  '/// Promise.resolve({ answer: twice(n), extra: true }) ~> { answer: 4 }',
  "/// JSON.parse('{') throws 'JSON'",
  '/**',
  ' * ```ts',
  ' * twice(3)',
  ' * ```',
  ' */',
  'export let twice = (n: number) => n * 2',
].join('\n')
equal(doctests(source).map((t) => t.op), [undefined, '->', '~>', 'throws'])
equal(fences(source, 'twice.ts').map((f) => f.code.trim()), ['twice(3)'])
````

Each example is compiled to a temporary module beside its page, preserving
relative import resolution and line numbers, and removed after loading.

## Finding tests and pages

`tested` recognizes test module paths. `paged` recognizes module and Markdown
paths except test modules. `examples` checks source for examples that run.
`walk` returns sorted, unique files under paths; directory traversal skips
hidden entries, `vendor`, `node_modules` and `.wrangler`. `find` returns test
modules and pages with examples that run.

```ts
import { equal } from '@yaks/testing'
import { examples, paged, tested } from '@yaks/testing/find'

equal(tested('sum_test.ts'), true)
equal(paged('README.md'), true)
equal(paged('sum_test.ts'), false)
let source = `${'`'.repeat(3)}ts\n1 + 1\n${'`'.repeat(3)}`
equal(examples('README.md', source), true)
```

## Running

```sh
deno run -A jsr:@yaks/testing/main [--tag=t]... [--platform=p] [--all] \
  [--also=path]... [--keys=file] [--timeout=ms] [--times=dir] [--rest=file] \
  [--claims=dir] [--part=n] [--verbose] path...
```

A path names a test module, a page, or a directory holding them. Files load one
at a time; each file's tests run before the next file loads. A file that cannot
load fails as a test. A test that exceeds `--timeout` (default 50000 ms) of its
own time (`own`: the runtime's and every process it started) fails and the
runner continues; the timeout does not cancel its body. A failed test sets exit
code 1; an unknown flag sets exit code 2.

An error nobody caught or a rejection nobody handled fails the test running when
it surfaces. Each file has its own global `error` and `unhandledrejection`
events: what it listens for there, by `addEventListener` or `onerror` and
`onunhandledrejection`, hears each, and one it cancels with `preventDefault()`
fails no test. A file's listeners end with it.

The runner says each test as it runs (`adds ... ok (120µs)`), a failed test's
errors right after its line, so a runtime that dies before it ends has still
said them, then a closing report: each failed test's name and file with its
errors again, then the counts. An error keeps only the stack frames in the
current directory, named from it, and none of the runner's own modules (`run.ts`
lists them). Past 30 lines, it keeps where it failed and its outermost frame,
which usually names the test's own call. V8 keeps the 60 innermost frames of a
stack (set in `bin/test.ts` and the macOS workflow), so a chain of more than 60
frames from the throw down to its test loses that call. `--verbose` says each
error whole, names the failures again, and says what planning and loading took.

`--tag` selects tests carrying every named tag; comma-separated tags are also
accepted. `--platform` supplies the runtime's tag, so selecting that tag keeps
all tests in the runtime. `--times` writes what the run took, in milliseconds,
to `<dir>/<platform>.json` (`tests.json` without a platform, and
`<platform>-<n>.json` with `--part=n`): the whole run, its planning and loading,
each file's load, each test that ran with its file, name, wall time (`ms`), CPU
time (`cpu`) and whether it passed. A test's CPU time is the user and system
time of the thread it runs on and of the child processes reaped while it ran
(`threadtime` from @yaks/benchmark). Waiting for timers, I/O or a CPU
contributes no CPU time. The per-test performance budget uses `cpu`; wall time
remains diagnostic. Existing budget records are marked `legacy-wall-ceilings`:
retained upper bounds that `--write` lowers using CPU samples. The report also
records each file the run remembered as passed, with its proof in the pass
record (`forget` from `@yaks/testing/deps` takes one back), and how many tests
it skipped and files it left out as unchanged.

A runtime keeps loaded modules and their reachable state until it exits. When
its resident memory crosses the limit after a file, `--rest` lets it release
shared fixtures and check again. If it still exceeds the limit, it records the
remaining files for a fresh runtime. Runtimes given the same files and one
`--claims` directory divide them: each file runs in the first to claim it. The
standalone limit is 1 GiB. The repo runner uses 3 GiB and combines each
platform's reports in order.

The process's other threads are left out because their work is not the test's.
V8 compiles and collects garbage on background threads whenever it likes, often
for a module loaded several tests before, and the whole process's CPU would
charge that to whichever test is running. What the test runs on its own thread,
the interpreter, the compiling it waits for and the collecting it triggers
there, counts, so a test reads over only when its own work grew. A test's work
in a worker or in Deno's blocking I/O threads does not count; a test that does
its work there is timed by its wall time.

A file whose tests all passed is skipped while its dependencies are unchanged.
Its **key** includes module dependencies resolved by `deno info`, files named
with a literal `new URL('./fixture.json', import.meta.url)` or a literal path in
a Deno file read, the runner's unconditional imports, config, lock, Deno version
and paths supplied by `--also`. A directory named this way is a place, not its
contents, and a directory's listing leaves out what the runner writes beside a
page while it runs. The runner also observes Deno file reads: a directory it
walks (its listing), a file at a computed path, and each module it asks for by
`import()` or `importing` from `@yaks/fp/imports`, one already loaded included,
with that module's whole graph. A pass is kept by its **proof**: the key and
what each observed path holds. Observation retains unique paths in memory; it
produces no permission audit and never observes FFI calls. The pass record is
`$XDG_CACHE_HOME/yak/tests-passed.log`, or `~/.cache/yak/tests-passed.log` when
`XDG_CACHE_HOME` is unset, a proof a line, shared by checkouts on the machine: a
run appends its own passes, so runs at once keep each other's. What each file
read as it last passed is kept beside it in `tests-reads-v3.json`, reading
nothing included. Each checkout keeps its own stores under `yak/checkouts/`
(`stores` from `@yaks/testing/kept`), since checkouts differ: what deno says
each module imports, in `graph-v4.json` by the module's import lines
(`importing`) and the configs and lock that resolve it (`remembered`), so a
survey asks `deno info` only of modules whose imports changed since, or that a
package's changed manifest may resolve otherwise. What an example page imports
is worked out from the rest, and a long ask is kept part by part, so a run cut
short leaves the next one less to ask. A new checkout starts from the one any
checkout under the same deno.json, deno.lock, package.json and pnpm lock wrote
last (`yak/graphs/`, `graphSeed`), compared by what in them decides how an
import resolves (`deciding` in `resolves.ts`). Kept there too: what each file
surveyed held, in the file facts cache, and what each page's examples are, in
`pages.json` (`discover`'s `store`), each by the file's inode, size and times
(`byStatus`), so a file unchanged is not read again. What each file took to load
and run in `tests-took.json` (`took`, `tally`), which a caller can hand `choose`
as a file's `cost`. `--all` bypasses the record; a run filtered by tag records
no passes. `--keys` names a JSON file holding the key of each file given, from a
caller that chose them already (`choose` from `@yaks/testing/choose`): every
file given runs. `--cases` names a JSON file holding, for a file that runs only
some of its tests, their names; such a file records no pass.

`choose` always keeps changed files, tests importing edited declarations, direct
consumers of other changes, and tests that read the changed file or list its
directory, unless `SET` or more files read it: a path that many read (a served
asset, the lockfile) is read by what they share, and its readers compete for the
budget. A test module kept only for importing edited declarations runs just the
tests whose bodies say them, directly or through the module's own declarations
(`cases` in `names.ts`); setup the whole module runs says them, and it runs
whole. A private helper is part of the declarations that use it. Calling another
exported declaration adds a step within or across modules. Tests of those
callers rank after direct consumers, up to `STEPS` steps (`naming` in
`names.ts`). Other files rank by **distance**, the number of imports from a
changed module to the file or a recorded read. Distance stops at a module that
loads more than `WIDE` others. Such a module composes a platform, so nearly
every change reaches its importers and that path says nothing about them. Given
each path's package (`owner`), the files of a changed package a distance
reaches, its README examples among them, come first. The files importing a
changed package from another, and a changed package's files reached only through
a wide module, come next. The rest run nearest and cheapest first, followed by
files with no distance if budget remains. The runner counts deferred files as
`beyond`.

Running a file follows its static imports and the modules recorded for it, so a
change behind an `import()` that neither it nor its runtime made for a module it
loads does not select it. A file with no record follows every `import()`. So
does a module another names with `new URL`, which a subprocess or worker may
run.

A runtime's files share its modules, so a module that keeps what an `import()`
gave it makes that call for the first file alone. A file is therefore recorded
with what it was seen to ask for, and with what any module it loads had already
asked for in its runtime (`inherited` in `reads.ts`). A loader that keeps a
module for callers that never load the loader itself says so on each hit, with
`imported` from `@yaks/fp/imports`.

A file that reads a registry another module filled asked for nothing either: it
loads the registry, never the filler. So a register door says what it was handed
with `filled`, and each read of it says so with `used`, both from
`@yaks/fp/fills`. The runner records the filler for each file that reads, but
for a filler that is a test file, whose entries are its own to take out again. A
registry with no such door is not followed, so a new one gets both.

In this repository, `deno task test` chooses what runs before it starts
anything, then starts one runner runtime for each platform holding a file that
runs (deno and terminal), each observing its own reads.

## Controlling time

A **virtual clock** runs scheduled callbacks when a test advances time. Inject
`clock()`'s `now` and `after` into the code's timer boundary.
`after(ms, callback)` returns a cancellation function. `advance(ms)` first turns
the event loop once, so work the caller queued sets its timers, then awaits
callbacks in chronological order, including callbacks scheduled by callbacks;
callbacks at the same time run in registration order. `stall(ms)` is a thread
that blocked for `ms`: the time passes at once, and each callback that fell due
runs late, before anything else that waited. `pending()` counts the callbacks
set that have neither run nor been cancelled. It leaves global timers and `Date`
unchanged.

Code that reads the time or sets a timer takes a clock (@yaks/fp `Clock`, the
runtime's `system` by default), and a test hands it one of its own. A test never
replaces the runtime's clock or timers, with @std/testing's `FakeTime`, a stub
of `setTimeout` or an assignment to `Date.now`: every test file in a run shares
one runtime, and a faked global counts, moves and swallows timers that other
files started, so the verdict depends on which files ran first.

```ts
import { clock, equal } from '@yaks/testing'

let time = clock(100)
let expired = false
time.after(20, () => {
  expired = true
})
await time.advance(19)
equal(expired, false)
await time.advance(1)
equal([expired, time.now()], [true, 120])
```

## Limits

Assertions and waiting work in runtimes with timers. Without `Deno.test` or the
runner, declaring tests does not execute them. The runner and discovery
functions need Deno. The runner uses `deno info` for dependencies and `/proc` to
identify temporary examples left by ended processes. Native code, child
processes and Node filesystem APIs are outside read observation: keep those
dependencies static, supply them through a generic boundary, or name additional
inputs with `--also`.
