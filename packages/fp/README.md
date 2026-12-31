# @yaks/fp

Small functions for composition, object copies, lists, comparison and waits,
with no dependencies. Pipes and sequential steps stay synchronous until an input
or a step returns a promise.

A **curried function** takes arguments in successive calls: `add(2)(3)` adds 2
to 3. **nil** means `null` or `undefined`; `0`, `false` and `''` are not nil. A
**pipe** applies functions left to right and stops at nil (`pipe`).

```ts
import { defaults, guard, inc, pipe, prop, tally, update } from '@yaks/fp'
import { equal } from '@yaks/testing'

let next = pipe(
  defaults({ count: 0 }),
  update({ count: inc }),
  prop('count'),
  guard((n: number) => n > 0),
)
equal(next({ count: null }), 1)
equal(next({ count: -2 }), undefined)
equal(tally('status')([{ status: 'open' }, { status: 'open' }]), { open: 2 })
```

## Exports

| Export              | Provides                                                                                                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/fp`          | All functions, `Fn` (a function of any shape), `Table` (see [Dispatch](#dispatch)), `Clock`, with `system` (see [Waits](#waits)), and `Kept`, `Hold` and `Scope` (see [Shared reads](#shared-reads)) |
| `@yaks/fp/census`   | `counted`, `census`: what this process holds in memory, counted by its holders                                                                                                                       |
| `@yaks/fp/imports`  | `importing`, `imported`, `watchImports`: observable module loading                                                                                                                                   |
| `@yaks/fp/fills`    | `filled`, `used`, `watchFills`: which module filled a registry that another reads                                                                                                                    |
| `@yaks/fp/lens`     | `document`, `documentChain`, `format`, `history`, `timestamp`: reversible changes between versions of a JSON document (see [Old documents](#old-documents))                                          |
| `@yaks/fp/progress` | `progress`: turn saved work markers and caller-provided messages into the status a person sees                                                                                                       |

`@yaks/fp/imports` supplies the module-loading boundary: `importing(specifier)`
notifies `watchImports(listener)` observers before delegating to the runtime,
including cached loads. `imported(specifiers)` reports a loader's own cache
hits. The function returned by `watchImports` removes that observer.

`@yaks/fp/census` says what a process holds where its runtime gives no figure
for memory. Whoever holds something calls `counted(name, owner, held, count)`
once, and `census()` sums the counts under each name for the owners still alive.

`@yaks/fp/fills` does the same for a registry, which a reader imports without
importing what filled it. The registry's register door passes what it filled
through `filled`, its read door passes what it read through `used`, and
`watchFills(listener)` hears the module that did the filling:

```ts ignore
let held: Renderer[] = []
export let register = (renderer: Renderer) => void filled(held).push(renderer)
export let renderers = () => used(held)
```

`filled` is given the array or map itself where entries gather, and the entry
where one replaces another. With no observer both only answer their argument.

## Composition and values

`compose` applies functions right to left. Given one function, it waits for
another function to compose beneath it. `pipe` also stops when its input is nil;
an empty pipe returns its input. `guard` returns `undefined` when its predicate
fails, which stops a pipe.

`tap` calls a function and returns its input; it does not wait for a promise
returned by that function. `typeOf` distinguishes null, arrays, regexes,
promises, maps and sets from the other `typeof` results. `once(f)` calls `f` the
first time it is asked and answers that first answer every time after; a promise
is kept as itself, so callers waiting at once share one wait.

`json(value)` is `JSON.stringify` for a plain value that may hold a very long
string. V8 ends the whole process, rather than throwing, when its fast path
meets a string past 256 million characters; `json` keeps such a value off it.

```ts
import {
  always,
  compose,
  guard,
  id,
  inc,
  isNil,
  negate,
  not,
  once,
  or,
  pipe,
  tap,
  typeOf,
} from '@yaks/fp'
import { equal } from '@yaks/testing'

let seen: number[] = []
equal(pipe(guard((n: number) => n > 0), tap((n) => seen.push(n)), inc)(2), 3)
equal(pipe(guard((n: number) => n > 0), inc)(-1), undefined)
equal(seen, [2])
equal(pipe(inc)(null), null)
equal(pipe()(false), false)
equal(compose(String, inc, inc)(5), '7')
equal(compose(String)(inc)(5), '6')
equal(id(7), 7)
equal(always(7)(), 7)
let made = 0
let first = once(() => ++made)
equal([first(), first(), made], [1, 1, 1])
equal(isNil(null), true)
equal(isNil(0), false)
equal(negate(isNil)(0), true)
equal(not(false), true)
equal(or(10)(null), 10)
equal(or(10)(0), 0)
equal([null, [], /a/, new Map(), new Set(), Promise.resolve(1)].map(typeOf), [
  'null',
  'array',
  'regex',
  'map',
  'set',
  'promise',
])
```

## Synchronous values and promises

`isPromise` recognizes a value with a callable `then`, including a thenable that
is not a native `Promise`. `after(v, f)` calls `f` with a plain value
immediately or through `v.then(f)` when `v` is a promise. `f` may itself return
a promise.

`together(values)` is several such values as one: `Promise.all` when any of them
is a promise, else the values themselves, so a synchronous run that reads two
things at once stays synchronous.

`each(items, seed, step)` carries an accumulator through items in order.
`over(items, fn)` runs a function for each item in order and returns `null`.
Both wait for a step's promise before proceeding. A pipe also waits for a
promise before testing for nil or applying its next function.

`lanes(n)` is `over` with `n` items in flight: each lane takes the next item
when its last one settles, and the first failure stops them all and is thrown.
`gated(n)` bounds work that is not one list: it runs at most `n` of whatever its
callers hand it, and the rest wait in the order they came.

```ts
import {
  after,
  each,
  inc,
  isPromise,
  lanes,
  over,
  pipe,
  together,
} from '@yaks/fp'
import { equal } from '@yaks/testing'

equal(after(1, inc), 2)
equal(together([1, 'a']), [1, 'a'])
equal(await together([1, Promise.resolve('a')]), [1, 'a'])
equal(await after(Promise.resolve(1), inc), 2)
equal(isPromise({ then: () => {} }), true)
equal(each([1, 2, 3], 0, (sum, n) => sum + n), 6)
equal(await each([1, 2, 3], 0, (sum, n) => Promise.resolve(sum + n)), 6)
let seen: number[] = []
equal(
  await over([1, 2], async (n) => {
    seen.push(n)
  }),
  null,
)
equal(seen, [1, 2])
let doubled: number[] = []
equal(await lanes(2)([1, 2, 3], async (n) => void doubled.push(n * 2)), null)
equal(doubled, [2, 4, 6])
equal(await pipe(inc, (n: number) => Promise.resolve(n), inc)(1), 3)
equal(await pipe(() => Promise.resolve(null), inc)(1), null)
```

## Dispatch

A **tag** is the value `when` uses to select a function: `test(x)`, or `x`
itself when `test` is `null`. A **dispatch table** maps tags to functions, with
`_` as the default (`Table`). With no matching entry or default, `when` returns
its input. Each selected function receives the input and the tag.

Given a function instead of a dispatch table, `when` calls it only when the tag
is truthy.

```ts
import { always, isNil, typeOf, when } from '@yaks/fp'
import { equal } from '@yaks/testing'

let label = when(typeOf, { number: (n) => `#${n}`, _: String })
equal(label(7), '#7')
equal(label(true), 'true')
equal(when(typeOf, { number: String })('keep'), 'keep')
equal(when(null, { open: (_x, tag) => `${tag}!` })('open'), 'open!')
equal(when(isNil, always(0))(null), 0)
equal(when(isNil, always(0))(5), 5)
```

## Object copies

`beget` makes a shallow object copy and passes it to a function to modify.
`set`, `update`, `defaults` and `incProp` also return object copies. `set`
overlays values; `update` applies a function to each named value; `defaults`
fills named nil values. `incProp` increments a named count, starting from zero
when nil. These copies retain references to nested objects.

`prop` reads a key, or returns a supplied function unchanged. `mapObj` maps
values with their keys; given an array of objects, it maps each object's entries
and keeps the last result for each repeated key.

```ts
import {
  beget,
  defaults,
  inc,
  incProp,
  mapObj,
  prop,
  set,
  update,
} from '@yaks/fp'
import { equal } from '@yaks/testing'

let original = { count: 1, label: 'a' }
equal(
  beget(original, (copy) => {
    copy.count = 2
  }),
  { count: 2, label: 'a' },
)
equal(set({ label: 'b' })(original), { count: 1, label: 'b' })
equal(update({ count: inc })(original), { count: 2, label: 'a' })
equal(original, { count: 1, label: 'a' })
equal(defaults({ count: 0, label: 'a' })({ count: null }), {
  count: 0,
  label: 'a',
})
equal(incProp('count')({}), { count: 1 })
equal(prop('label')(original), 'a')
equal(prop(inc)(1), 2)
equal(mapObj((v: number, k) => `${k}${v}`)({ a: 1 }), { a: 'a1' })
equal(mapObj(inc)([{ a: 1, b: 1 }, { b: 2 }]), { a: 2, b: 3 })
```

## Lists and counts

`map`, `filter` and `reject` return arrays. `fold(fn, init)` accumulates a value
with `fn(item, index)(accumulator)`, so `add` can be its step directly. `tally`
counts items by a key read with `prop`. It copies the counts for each item; for
large counts in a hot loop, consider accumulating into your own `Map`.

```ts
import {
  add,
  dec,
  filter,
  fold,
  inc,
  isNil,
  map,
  reject,
  tally,
} from '@yaks/fp'
import { equal } from '@yaks/testing'

equal(map(inc)([1, 2]), [2, 3])
equal(filter(isNil)([1, null, 2]), [null])
equal(reject(isNil)([1, null, 2]), [1, 2])
equal(fold(add, 0)([1, 2, 3]), 6)
equal(add(2)(3), 5)
equal(dec(3), 2)
equal(tally((n: number) => n % 2 ? 'odd' : 'even')([1, 2, 3]), {
  odd: 2,
  even: 1,
})
```

## Comparison and insertion

`cmp` compares values for `sort`. Arrays compare item by item, then by length;
values of different types compare by their `typeOf` names. A value with a `cmp`
method supplies its own comparison. Otherwise `cmp` uses `<` and `>` and returns
-1, 0 or 1.

`same(a, b)` says whether two values hold the same data: the same scalar, or
arrays and plain objects whose items are the same under the same keys. The order
an object's keys were written in does not matter.

`bsearch(x)(xs)` finds the insertion index in an array sorted by `cmp`, after
all equal items. It does not insert the value.

```ts
import { bsearch, cmp, same } from '@yaks/fp'
import { equal } from '@yaks/testing'

equal([10, 9, 1].sort(cmp), [1, 9, 10])
equal(same({ a: 1, b: [2] }, { b: [2], a: 1 }), true)
equal(same({ a: 1 }, { a: 1, b: null }), false)
equal(cmp([1, 'b'], [1, 'a']), 1)
equal(cmp([1], [1, 0]), -1)
equal(cmp<unknown>(1, '1'), -1)
equal(cmp<unknown>({ cmp: () => 1 }, 0), 1)
let sorted = [1, 2, 2, 4]
equal(bsearch(2)(sorted), 3)
sorted.splice(bsearch(3)(sorted), 0, 3)
equal(sorted, [1, 2, 2, 3, 4])
```

## Waits

A **clock** (`Clock`) is the time code keeps: `now()` says what time it is, in
milliseconds, and `after(ms, callback)` calls back after a delay and returns a
function that cancels it. `system` is the runtime's clock, `Date.now` and
`setTimeout`. Code that reads the time or sets a timer takes a clock, so a test
hands it one of its own (@yaks/testing `clock()`) instead of faking the
runtime's, which everything else in the runtime shares.

`backoff(attempts)` returns an exponential wait in milliseconds: 1000 at attempt
1, doubling up to 300000. `sleep(ms, signal?, clock?)` returns a promise that
resolves when the clock's timer expires or the signal aborts; aborting does not
reject. An already aborted signal resolves without waiting.
`within(asking, ms, clock?)` is what `asking` answers within `ms` of the clock's
time (`heard`), or null once they lapse. `unless(signal, work)` is what `work`
answers, or a rejection with the signal's reason as soon as it aborts, whether
or not the work heeds the signal. `turns(clock?, lapse?, hold?, beat?, pulse?)`
makes a first-come queue: each call takes a `Turn`, whose `ready` resolves when
it holds the turn and whose `end` passes it on. A turn woken and not taken
within `lapse` ms, or seen taken and still held `hold` ms later, passes on, so a
caller that never comes back cannot keep it. With `pulse`, a holder shows it is
alive on its own clock, and one silent for `lapse` ms passes on without waiting
out `hold`.

```ts
import { backoff, sleep, within } from '@yaks/fp'
import { clock, equal } from '@yaks/testing'

equal([1, 2, 3, 10].map(backoff), [1000, 2000, 4000, 300000])
let controller = new AbortController()
let waiting = sleep(300000, controller.signal)
controller.abort()
equal(await waiting, undefined)
equal(await sleep(300000, controller.signal), undefined)

let time = clock(), woke = false
let slept = sleep(60_000, undefined, time).then(() => woke = true)
await time.advance(60_000)
await slept
equal([woke, time.now()], [true, 60_000])

let late = within(new Promise(() => {}), 2000, time)
await time.advance(1000)
await time.advance(1000)
equal([await late, await within(Promise.resolve(1), 2000, time)], [null, 1])
```

## Shared reads

`sharing(kept, key, read, { limit?, scope? })` hands every caller asking for
`key` one answer. The first ask reads; its answer is kept in `kept` as a value,
and every ask after it gets that value. A failed read keeps nothing, so the next
ask reads again. `kept` is a Map, a WeakMap or any store with `has`, `get`,
`set` and `delete` (`Kept`); with a Map, `limit` keeps the newest asked keys.
`lazy(load)` is the same for one value, such as a module or a client.

`refreshing(kept, last, key, read, { failed, scope?, hold? })` is `sharing` for
an answer that changes rarely: once `kept` (an `expiring` one) lets a key go,
the answer before, held in `last`, is handed back at once while one read
refreshes both behind it. Only the first ask for a key waits on a read; a
refresh that fails goes to `failed`, and the next ask tries again.

A promise settles safely only in the I/O context that made it: a Worker drops a
wake one request gives another once that request has ended. So a read under way
is shared only within `scope` (a `Scope`: the host's object for the current
request, or a Durable Object), and two requests asking at once each read once.
With no scope, nothing under way is shared. `singleFlight(scope)` is the same
sharing without the kept value. `turns()` queues callers without waking one from
another: each looks at the queue on its own clock.

```ts
import { sharing } from '@yaks/fp'
import { equal } from '@yaks/testing'

let kept = new Map<string, string>()
let reads = 0
let read = () => Promise.resolve(`page ${++reads}`)
let request = {}
let scope = () => request
let [a, b] = [
  sharing(kept, 'k', read, { scope }),
  sharing(kept, 'k', read, { scope }),
]
equal([await a, await b, reads], ['page 1', 'page 1', 1])
equal([await sharing(kept, 'k', read), reads, kept.get('k')], [
  'page 1',
  1,
  'page 1',
])

// Unscoped asks under way share nothing; each answers its own read, and the
// first is kept.
let [c, d] = [sharing(kept, 'n', read), sharing(kept, 'n', read)]
equal([await c, await d, reads, kept.get('n')], [
  'page 2',
  'page 3',
  3,
  'page 2',
])

let failing = sharing(kept, 'f', () => Promise.reject(new Error('down')))
await failing.catch(() => {})
equal(await sharing(kept, 'f', read), 'page 4')
```

## Old documents

A JSON format declares each change it makes as a lens step, named by the moment
it was made (`YYYYMMDDHHMMSS`), in the package that owns the format. Its reader
runs an older document forward, so the code after it only sees the current
shape. A document says which steps it holds in a top-level `$speaks` map,
package to ISO 8601 timestamp; one with no entry was written before any step. A
reader stamps what it changed, and a writer writes through `write`, which stamps
every document.

```ts
import { format } from '@yaks/fp/lens'
import { equal } from '@yaks/testing'

let recipes = format('@acme/recipes', [{
  step: 20261003140000,
  ops: [{ rename: { from: 'title', to: 'name' } }],
}])
let $speaks = { '@acme/recipes': '2026-10-03T14:00:00Z' }
equal(recipes.read<object>({ title: 'Cake' }), { name: 'Cake', $speaks })
equal(recipes.write<object>({ name: 'Pie' }), { name: 'Pie', $speaks })
```

The operations are tabled in [@yaks/lens](../lens), which adds the graph's
adapters. A document whose `$speaks` is newer than the reader's steps is left as
it is. A landed step never changes; a new one is stamped later than every step
before it.

## Limits

The package has no dependencies. `system` needs the runtime's timer APIs, and
`sleep` uses `AbortSignal` when one is supplied. Object copies are shallow, and
these functions do not enforce immutability of their inputs or of user
functions.
