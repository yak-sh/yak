// A vocabulary of small curried functions, each word made of the words above
// it. A value is never changed in place: a change is a copy, tweaked and
// returned (`beget`). A `pipe` stops at the first nil, so a check is a
// function that answers nothing (`guard`), and it goes async only when a
// value on the way is a promise.

/** A function of any shape: the vocabulary composes whatever it is given. */
// deno-lint-ignore no-explicit-any -- words take and answer anything
export type Fn = (...args: any[]) => any

/** A dispatch table for `when`: a function per tag, `_` the default. */
export type Table = { [tag: string]: Fn }

/// id(1) -> 1
/** The value itself. */
export let id = <T>(x: T): T => x

// Past this many characters a string is written the slower way.
let LONG = 1 << 24
let long = (v: unknown): boolean =>
  typeof v == 'string'
    ? v.length > LONG
    : !!v && typeof v == 'object' && Object.values(v).some(long)

/// json(['a', 1, null]) -> '["a",1,null]'
/** `JSON.stringify`, for a plain value that may hold a very long string. V8's
 * fast path ends the whole process ('Fatal process out of memory: Zone') on
 * one string past 256 million characters: clearing a row that held a 297 MB
 * text killed yak-work and every run it held (bug 0775675f). Given a replacer
 * it takes its other path, which writes the string or throws. That path is
 * slower, so only a value holding a long string takes it. */
export let json = (value: unknown): string =>
  long(value) ? JSON.stringify(value, (_key, v) => v) : JSON.stringify(value)

/// let n = 0
/// let one = once(() => ++n)
/// [one(), one(), n] -> [1, 1, 1]
/**
 * `f`, called the first time it is asked for and never again: every later
 * asking answers the first answer. A promise is kept as itself, so callers
 * waiting at once share one wait: keep one only where a single I/O context
 * reaches it (see {@link Scope}), and hold a value anywhere else.
 */
export let once = <T>(f: () => T): () => T => {
  let held: { v: T } | undefined
  return () => (held ??= { v: f() }).v
}

/**
 * `load`'s answer, kept as a value once it lands. Until then each call loads
 * for itself, so no caller awaits a promise another made (see {@link Scope}):
 * the way to load a module or build a client once at module scope. A failed
 * load keeps nothing.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { lazy } from '@yaks/fp'
 *
 * let loads = 0
 * let client = lazy(async () => ({ id: ++loads }))
 * let [a, b] = await Promise.all([client(), client()])
 * assertEquals([a, b, await client(), loads], [{ id: 1 }, { id: 1 }, { id: 1 }, 2])
 * ```
 */
export let lazy = <T>(load: () => Promise<T>): () => Promise<T> => {
  let held: { v: T } | undefined
  return async () => {
    if (held) return held.v
    let v = await load()
    return (held ??= { v }).v
  }
}

/// always(1)() -> 1
/** A function answering `x`, whatever it is given. */
export let always = <T>(x: T) => (): T => x

/// tap(inc)(1) -> 1
/** Calls `f` for what it does, and answers the value it was given. */
export let tap =
  <T, R extends unknown[]>(f: (x: T, ...rest: R) => unknown) =>
  (x: T, ...rest: R): T => (f(x, ...rest), x)

/// typeOf(null) -> 'null'
/// typeOf([]) -> 'array'
/// typeOf(/a/) -> 'regex'
/// typeOf(new Map()) -> 'map'
/// typeOf(1) -> 'number'
/** `typeof`, telling null, arrays, regexes, promises, maps and sets apart. */
export let typeOf = (x: unknown): string =>
  x === null
    ? 'null'
    : Array.isArray(x)
    ? 'array'
    : x instanceof RegExp
    ? 'regex'
    : x instanceof Promise
    ? 'promise'
    : x instanceof Map
    ? 'map'
    : x instanceof Set
    ? 'set'
    : typeof x

/// isNil(null) -> true
/// isNil(0) -> false
/** Whether `x` is null or undefined. */
export let isNil = (x: unknown): x is null | undefined => x == null

/// not(0) -> true
/** The opposite of a value's truth. */
export let not = (x: unknown): boolean => !x

let of = (f: Fn, g: Fn): Fn => (...xs) => f(g(...xs))

/// compose(String, inc, inc)(5) -> '7'
/// compose(compose(String), add)(7)(2) -> '9'
/**
 * Functions applied right to left: `compose(f, g)(x)` is `f(g(x))`. Given
 * only `f`, it waits for the function to go under it.
 */
export let compose = (f: Fn, ...fs: Fn[]): Fn =>
  fs.length ? fs.reduce(of, f) : (g: Fn) => of(f, g)

/// negate(isNil)(null) -> false
/** A predicate's opposite. */
export let negate: (f: Fn) => Fn = compose(not)

// Staying synchronous when nothing forces a promise. An interface may answer
// now or later: a storage adapter over an embedded database returns
// immediately, one over a network returns a promise, and the same pipeline
// has to serve both. So instead of making everything `async` (which would turn
// every embedded write into a promise, and every caller into an `await`), each
// step goes through `after`: a promise is awaited, a plain value passes
// straight through.
//
// The rule that falls out: a pipeline built only from synchronous parts stays
// synchronous end to end, and the first asynchronous part turns the rest of
// that one run into a promise chain. Nothing in between needs to know which.

/// isPromise(Promise.resolve(1)) -> true
/// isPromise({ then: id }) -> true
/// isPromise(1) -> false
/// isPromise(null) -> false
/** Whether a value is thenable: the test `after` and `each` branch on. */
export let isPromise = <T>(v: T | Promise<T>): v is Promise<T> =>
  !!v && typeof (v as Promise<T>).then == 'function'

/// after(1, inc) -> 2
/// after(Promise.resolve(1), inc) ~> 2
/**
 * `f` applied to a value that may still be in flight: a promise is awaited, a
 * plain value is passed straight in, and the answer is a promise only when
 * the value was one.
 */
export let after = <A, B>(
  v: A | Promise<A>,
  f: (a: A) => B,
): B | Promise<Awaited<B>> =>
  isPromise(v)
    ? v.then(f) as Promise<Awaited<B>>
    : f(v) as B | Promise<Awaited<B>>

/// each(['a', 'b', 'c'], '', (s, c) => s + c) -> 'abc'
/// each(['a', 'b', 'c'], '', (s, c) =>
///   c == 'b' ? Promise.resolve(s + c) : s + c) ~> 'abc'
/// each([1, 2, 3], 0, (s, n) => Promise.resolve(s + n)) ~> 6
/**
 * `items` folded one at a time from `seed`, a step awaited only when it
 * answers a promise. While every step is synchronous this is a plain loop;
 * the first promise moves the items left into a promise chain, so a long
 * synchronous run never grows the stack.
 */
export let each = <T, A>(
  items: T[],
  seed: A,
  step: (acc: A, item: T) => A | Promise<A>,
): A | Promise<A> => {
  let acc: A | Promise<A> = seed
  for (let i = 0; i < items.length; i++) {
    if (isPromise(acc)) {
      let rest = items.slice(i)
      return acc.then(async (a) => {
        for (let j = 0; j < rest.length; j++) {
          let next = step(a, rest[j])
          a = isPromise(next) ? await next : next
        }
        return a
      })
    }
    acc = step(acc, items[i])
  }
  return acc
}

/// together([1, 'a']) -> [1, 'a']
/// together([1, Promise.resolve('a')]) ~> [1, 'a']
/**
 * Several values that may still be in flight, as one: `Promise.all` when any
 * of them is a promise, else the values themselves, so a synchronous run stays
 * synchronous where `Promise.all` would always answer a promise.
 */
export let together = <T extends readonly unknown[]>(
  values: readonly [...T],
):
  | { -readonly [K in keyof T]: Awaited<T[K]> }
  | Promise<
    { -readonly [K in keyof T]: Awaited<T[K]> }
  > =>
  values.some(isPromise)
    ? Promise.all(values) as Promise<
      { -readonly [K in keyof T]: Awaited<T[K]> }
    >
    : values.slice() as { -readonly [K in keyof T]: Awaited<T[K]> }

/// let seen: string[] = []
/// over(['a', 'b'], (s) => seen.push(s)) -> null
/// seen -> ['a', 'b']
/// over([1], (n) => Promise.resolve(n)) ~> null
/** `fn` run over each item in order, for what it does: `each` with no sum. */
export let over = <T>(
  items: T[],
  fn: (item: T) => unknown,
): null | Promise<null> =>
  each(items, null, (_, item) => after(fn(item), always(null)))

/// let open = 0, most = 0
/// let busy = () =>
///   (most = Math.max(most, ++open), Promise.resolve().then(() => open--))
/// lanes(2)([1, 2, 3, 4, 5], busy) ~> null
/// most -> 2
/// let ran: number[] = []
/// let fails = (n: number) => (ran.push(n), Promise.reject(new Error('no')))
/// lanes(1)([1, 2, 3], fails) throws 'no'
/// ran -> [1]
/**
 * `fn` run over the items `n` at a time, for what it does: `over` with that
 * many in flight. A lane takes the next item as soon as its last one settles,
 * so one slow item holds up only its own lane, and the first failure stops
 * every lane taking more and is thrown.
 */
export let lanes =
  (n: number) =>
  async <T>(items: T[], fn: (item: T) => unknown): Promise<null> => {
    let next = 0
    let lane = async () => {
      while (next < items.length) {
        try {
          await fn(items[next++])
        } catch (e) {
          next = items.length
          throw e
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, lane))
    return null
  }

/// let inside = 0, peak = 0
/// let enter = () =>
///   (peak = Math.max(peak, ++inside), Promise.resolve().then(() => inside--))
/// let two = gated(2)
/// Promise.all([1, 2, 3, 4].map(() => two(enter))).then(() => peak) ~> 2
/**
 * At most `n` of what is handed it run at once; the rest wait their turn, in
 * the order they came. {@link lanes} for work that is not one list: callers
 * that know nothing of each other share the one gate. One that fails passes
 * its turn on, and its failure is its own caller's.
 */
export let gated = (
  n: number,
): <T>(run: () => Promise<T>) => Promise<T> => {
  let free = n
  let waiting: (() => void)[] = []
  return async <T>(run: () => Promise<T>): Promise<T> => {
    if (free) free--
    else await new Promise<void>((turn) => waiting.push(turn))
    try {
      return await run()
    } finally {
      let next = waiting.shift()
      if (next) next()
      else free++
    }
  }
}

/// firstFound([1, 2, 3, 4], (n) => Promise.resolve(n > 2 ? n * 10 : null)) ~> 30
/// firstFound([], () => Promise.resolve(1)) ~> null
/// let asked: number[] = []
/// let look = (n: number) => (asked.push(n), Promise.resolve(n == 4 ? 'd' : null))
/// firstFound([1, 2, 3, 4, 5, 6, 7, 8], look) ~> 'd'
/// asked -> [1, 2, 3, 4, 5, 6, 7]
/**
 * What `find` answers for the first of `items`, in order, that it answers
 * anything for, else null. It looks in batches that double up to `most`, each
 * batch at once: one look when the first item has it, and a long run of
 * misses costs a few round trips rather than one per item.
 */
export let firstFound = async <T, R>(
  items: Iterable<T>,
  find: (item: T) => Promise<R | null>,
  most = 8,
): Promise<R | null> => {
  let batch: T[] = [], size = 1
  let look = async () => {
    let found = (await Promise.all(batch.map(find))).find((r) => r != null)
    batch = []
    size = Math.min(size * 2, most)
    return found ?? null
  }
  for (let item of items) {
    if (batch.push(item) < size) continue
    let found = await look()
    if (found != null) return found
  }
  return batch.length ? await look() : null
}

let step = (x: unknown, f: Fn): unknown => after(x, (v) => v == null ? v : f(v))

/// pipe(inc, inc)(2) -> 4
/// pipe(inc, inc)(null) -> null
/// pipe(inc, always(null), inc)(3) -> null
/// pipe(inc, (n) => Promise.resolve(n), inc)(3) ~> 5
/// pipe(inc, (n) => Promise.resolve(null), inc)(3) ~> null
/// pipe()(1) -> 1
/**
 * Functions applied left to right, stopping at the first nil. It goes async
 * only when a value on the way is a promise, and then answers one.
 */
export let pipe = (...fs: Fn[]): Fn => (x) => fs.reduce(step, x)

/// when(isNil, always(0))(null) -> 0
/// when(isNil, always(0))(5) -> 5
/// when(typeOf, { number: inc, _: String })(1) -> 2
/// when(typeOf, { number: inc, _: String })(true) -> 'true'
/// when(typeOf, { number: inc })('a') -> 'a'
/// when(null, { a: (x, tag) => tag + '!' })('a') -> 'a!'
/**
 * Dispatch on a tag: `test(x)`, or `x` itself without a test. Given a
 * function, it runs when the tag holds and `x` passes untouched when not;
 * given a table, the tag's entry runs, or `_`, or nothing does. Either is
 * called with `x` and the tag.
 */
export let when = (test: Fn | null, desc: Fn | Table): Fn => (x) => {
  let tag = test ? test(x) : x
  return typeof desc == 'function'
    ? tag ? desc(x, tag) : x
    : (desc[tag] ?? desc._ ?? id)(x, tag)
}

/// guard(Array.isArray)([1]) -> [1]
/// guard(Array.isArray)(1) -> undefined
/** The value when `pred` holds, and nothing otherwise: a `pipe` stops there. */
export let guard = <T>(pred: (x: T) => unknown) => (x: T): T | undefined =>
  pred(x) ? x : undefined

/// or(1)(null) -> 1
/// or(1)(2) -> 2
/** The value, or `def` in place of nil. */
export let or = <D>(def: D) => <T>(x: T): NonNullable<T> | D => x ?? def

/// prop('a')({ a: 1 }) -> 1
/// prop(inc)(1) -> 2
/** A key's reader: `prop(k)(o)` is `o[k]`. A function is its own reader. */
export let prop: (k: PropertyKey | Fn) => Fn = when(typeOf, {
  function: id,
  _: (k: PropertyKey) => (o: Record<PropertyKey, unknown>) => o[k],
})

/// let held = { a: 1 }
/// beget(held, (o) => o.a = 2) -> { a: 2 }
/// held -> { a: 1 }
/** A copy of `x`, tweaked by `fn`: the value it was made from is untouched. */
export let beget = <T extends object>(x: T, fn: (copy: T) => unknown = id): T =>
  tap(fn)({ ...x })

/// Object.isFrozen(frozen({ a: { b: 1 } }).a) -> true
/** `v` made immutable all the way down, for a value a cache hands to every
 * caller. A part already frozen is taken as frozen throughout. */
export let frozen = <T>(v: T): T => {
  if (v && typeof v == 'object' && !Object.isFrozen(v)) {
    for (let x of Object.values(v)) frozen(x)
    Object.freeze(v)
  }
  return v
}

/// mapObj(inc)({ a: 1, b: 2 }) -> { a: 2, b: 3 }
/// mapObj((v, k) => k + v)({ a: 1 }) -> { a: 'a1' }
/// mapObj(inc)([{ a: 1, b: 1 }, { b: 2 }]) -> { a: 2, b: 3 }
/**
 * An object's values mapped, keys kept; `fn` gets each value and its key. A
 * list of objects is merged first, the last to name a key winning.
 */
export let mapObj =
  <V, W>(fn: (v: V, k: string) => W) =>
  (o: Record<string, V> | Record<string, V>[]): Record<string, W> =>
    Object.fromEntries(
      [o].flat().flatMap((x) => Object.entries(x))
        .map(([k, v]) => [k, fn(v, k)]),
    )

/// set({ a: 1 })({ a: 0, b: 2 }) -> { a: 1, b: 2 }
/** A copy of an object with `props` laid over it. */
export let set =
  <P extends object>(...props: P[]) => <T extends object>(o: T): T & P =>
    Object.assign({}, o, ...props)

/// update({ a: inc, b: dec })({ a: 1, b: 2 }) -> { a: 2, b: 1 }
/** A copy of an object with each named value passed through its function. */
export let update =
  (...fns: Table[]) => <T extends Record<string, unknown>>(o: T): T =>
    set(mapObj((f: Fn, k) => f(o[k]))(fns))(o)

/// defaults({ a: 'def', b: 1 })({ a: 'orig' }) -> { a: 'orig', b: 1 }
/// defaults({ a: 1 })({ a: null }) -> { a: 1 }
/** A copy of an object with each nil value `props` names filled from it. */
export let defaults = (
  ...props: Record<string, unknown>[]
): <T extends Record<string, unknown>>(o: T) => T => update(mapObj(or)(props))

/// add(1)(2) -> 3
/** `a + b`, `b` given first. */
export let add = (b: number) => (a: number): number => a + b

/// inc(1) -> 2
export let inc: (a: number) => number = add(1)

/// dec(1) -> 0
export let dec: (a: number) => number = add(-1)

/// fold(add, 0)([1, 2, 3]) -> 6
/// fold((x) => (xs) => [x, ...xs], [])([1, 2]) -> [2, 1]
/**
 * A list folded into one value from `init`. Each item comes first, so a
 * curried word is already a step: `fn(x, i)(acc)`.
 */
export let fold =
  <X, A>(fn: (x: X, i: number) => (acc: A) => A, init: A) =>
  (xs: readonly X[]): A => xs.reduce((acc, x, i) => fn(x, i)(acc), init)

/// incProp('a')({ a: 1 }) -> { a: 2 }
/// incProp('a')({}) -> { a: 1 }
/** A copy of an object with one count raised, from 0 where it is absent. */
export let incProp = (
  k: string,
): (o: Record<string, number>) => Record<string, number> =>
  compose(update({ [k]: inc }), defaults({ [k]: 0 }))

let none: Record<string, number> = {}

/// tally('a')([{ a: 'b' }, { a: 'b' }, { a: 'c' }]) -> { b: 2, c: 1 }
/// tally((n) => n % 2 ? 'odd' : 'even')([1, 2, 3]) -> { odd: 2, even: 1 }
/** How many items share each key: a property's name, or a function. */
export let tally = (
  key: PropertyKey | Fn,
): (xs: readonly unknown[]) => Record<string, number> =>
  fold(compose(incProp, prop(key)), none)

/// groupBy([1, 2, 3], (n) => n % 2 ? 'odd' : 'even') -> new Map([['odd', [1, 3]], ['even', [2]]])
/**
 * The items under each key `fn` gives them, keys in the order first met:
 * `Map.groupBy`, which browsers before Safari 17.4 and Chrome 117 lack.
 */
export let groupBy = <X, K>(
  xs: Iterable<X>,
  fn: (x: X, i: number) => K,
): Map<K, X[]> => {
  let groups = new Map<K, X[]>(), i = 0
  for (let x of xs) {
    let k = fn(x, i++)
    let group = groups.get(k)
    if (group) group.push(x)
    else groups.set(k, [x])
  }
  return groups
}

/// toBase64(new Uint8Array([104, 105])) -> 'aGk='
/**
 * Bytes as base64: `Uint8Array.prototype.toBase64` where the runtime has it,
 * which browsers before Chrome 140 and Safari 18.2 lack.
 */
export let toBase64 = (bytes: Uint8Array): string => {
  let native = (bytes as { toBase64?: () => string }).toBase64
  if (native) return native.call(bytes)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(text)
}

/// fromBase64('aGk=') -> new Uint8Array([104, 105])
/**
 * The bytes base64 text names: `Uint8Array.fromBase64` where the runtime has
 * it, which browsers before Chrome 140 and Safari 18.2 lack.
 */
export let fromBase64 = (text: string): Uint8Array<ArrayBuffer> => {
  let native = (Uint8Array as { fromBase64?: (t: string) => Uint8Array })
    .fromBase64
  if (native) return native(text) as Uint8Array<ArrayBuffer>
  let binary = atob(text)
  let bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/// toBase64url(new Uint8Array([251, 255])) -> '-_8'
/** Bytes as base64url (RFC 4648 §5), without padding: safe in a URL, a
 * cookie or a header. */
export let toBase64url = (bytes: Uint8Array): string =>
  toBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

/// fromBase64url('-_8') -> new Uint8Array([251, 255])
/** The bytes base64url text names, padded or not. */
export let fromBase64url = (text: string): Uint8Array<ArrayBuffer> =>
  fromBase64(text.replaceAll('-', '+').replaceAll('_', '/'))

/// wellFormed('a\uD800b') -> 'a�b'
/// wellFormed('😀') -> '😀'
/**
 * Text with each lone surrogate replaced by U+FFFD: `String.prototype.
 * toWellFormed`, which browsers before Safari 16.4 and Chrome 111 lack.
 */
export let wellFormed = (text: string): string =>
  text.replace(
    /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g,
    (c) => c.length == 2 ? c : '�',
  )

/// parseUrl('/a', 'https://x.com')?.href -> 'https://x.com/a'
/// parseUrl('nope') -> null
/**
 * The address text names, or null where it names none: `URL.parse`, which
 * browsers before Safari 18 and Chrome 126 lack. It answers for
 * `URL.canParse` too, which those before Safari 17 and Chrome 120 lack.
 */
export let parseUrl = (url: string | URL, base?: string | URL): URL | null => {
  try {
    return new URL(url, base)
  } catch {
    return null
  }
}

/// size(512) -> '512 B'
/// size(1536) -> '1.5 KB'
/// size(252706816) -> '241 MB'
/// size(1024 ** 3) -> '1 GB'
/**
 * Bytes as a person says them: `241 MB` is the number, and `252706816` is
 * noise. A tenth where it says something, and never where it does not, since
 * `1.0 GB` reads like a measurement of a ceiling of 1 GB.
 */
export let size = (bytes: number): string => {
  let units = ['B', 'KB', 'MB', 'GB', 'TB']
  let n = 0
  while (bytes >= 1024 && n < units.length - 1) {
    bytes /= 1024
    n++
  }
  let round = !n || bytes >= 10 || Number.isInteger(bytes)
  return `${round ? Math.round(bytes) : bytes.toFixed(1)} ${units[n]}`
}

/// anySignal([AbortSignal.abort('stop'), new AbortController().signal]).reason -> 'stop'
/**
 * A signal that aborts when the first of `signals` does, with its reason:
 * `AbortSignal.any`, which browsers before Safari 17.4 and Chrome 116 lack.
 */
export let anySignal = (signals: AbortSignal[]): AbortSignal => {
  let builtin = AbortSignal as { any?: (signals: AbortSignal[]) => AbortSignal }
  if (builtin.any) return builtin.any(signals)
  let first = new AbortController()
  for (let signal of signals) {
    if (signal.aborted) {
      first.abort(signal.reason)
      break
    }
    signal.addEventListener('abort', () => first.abort(signal.reason), {
      once: true,
      signal: first.signal,
    })
  }
  return first.signal
}

/** A promise and the two calls that settle it. */
export type Resolvers<T> = {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

/**
 * A promise with its resolve and reject: `Promise.withResolvers`, built by
 * hand where it is missing, as in browsers before Safari 17.4 and Chrome 119.
 *
 * Make a promise another request settles or awaits here. workerd tags each
 * promise with the request that made it: one another request settles is
 * settled back in its own, and a request awaiting another's resumes in its
 * own. A `new Promise` in code V8 has optimized carries no tag, so whoever
 * settles it runs its waiters, inside the wrong request
 * (cloudflare/workerd#8228). The builtin is called, never inlined, so its
 * promise always carries one.
 */
export let resolvers = <T>(): Resolvers<T> => {
  let builtin = Promise as { withResolvers?: <T>() => Resolvers<T> }
  if (builtin.withResolvers) return builtin.withResolvers<T>()
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  let promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

/** One caller's place in {@link turns}: `ready` once it holds the turn, `end`
 * to pass it on, and `gone` once it holds it no longer. */
export type Turn = {
  ready: Promise<void>
  end: () => void
  gone: () => boolean
}

/**
 * A FIFO turn for each caller, which a caller that never comes back for it
 * cannot keep. No caller wakes another: each looks at the queue every `beat`
 * ms on its own clock and takes the turn once it heads it, so its promise
 * settles in the context that made it, wherever the queue is held. A turn
 * ahead that has gone untaken for `lapse` ms, or stood taken for `hold` ms,
 * in time the waiter could hear (a look more than a beat late counts
 * nothing), is passed on: its caller ended, or its request did.
 * A waiter can observe the owner at the head whenever that head changes.
 * With `pulse`, a holder shows it is alive on its own clock, and one silent
 * for `lapse` ms is passed on too, so `hold` can be long without a holder
 * whose request was canceled keeping the turn for all of it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { turns } from '@yaks/fp'
 *
 * let turn = turns()
 * let order: string[] = []
 * let a = turn(), b = turn()
 * let done = Promise.all([
 *   b.ready.then(() => order.push('b')),
 *   a.ready.then(() => (order.push('a'), a.end())),
 * ])
 * await done
 * b.end()
 * assertEquals(order, ['a', 'b'])
 * ```
 */
export let turns = <Owner = undefined>(
  clock: Clock = system,
  lapse = 1_000,
  hold = 5_000,
  beat = 10,
  pulse = false,
): (owner?: Owner, behind?: (owner: Owner | undefined) => void) => Turn => {
  type Place = { taken: boolean; owner: Owner | undefined; pulses: number }
  let queue: Place[] = []
  let drop = (p: Place) => {
    let at = queue.indexOf(p)
    if (at >= 0) queue.splice(at, 1)
  }
  return (owner, behind) => {
    let p: Place = { taken: false, owner, pulses: 0 }
    queue.push(p)
    let { promise: ready, resolve } = resolvers<void>()
    // The turn ahead as last seen, and how long it has stood so.
    // `silent` is how long since its last pulse.
    let ahead: Place | undefined, taken = false, stood = 0
    let pulses = 0, silent = 0
    let last = clock.now()
    let quiet = () => {}
    let live = () => {
      if (!queue.includes(p)) return
      p.pulses++
      quiet = clock.after(lapse / 4, live)
    }
    let look = (): void => {
      if (!queue.includes(p)) return
      let head = queue[0]
      if (head == p) {
        p.taken = true
        if (pulse) live()
        return resolve()
      }
      let now = clock.now(), step = now - last
      last = now
      if (head != ahead || head.taken != taken) {
        if (head != ahead) behind?.(head.owner)
        ahead = head, taken = head.taken, stood = 0
        pulses = head.pulses, silent = 0
      } else if (step <= 2 * beat) {
        stood += step
        silent = head.pulses == pulses ? silent + step : 0
        pulses = head.pulses
      }
      if (stood >= (taken ? hold : lapse) || pulse && silent >= lapse) {
        drop(head)
        return look()
      }
      clock.after(beat, look)
    }
    look()
    return {
      ready,
      end: () => (quiet(), drop(p)),
      gone: () => !queue.includes(p),
    }
  }
}

/**
 * A lock per key: each caller's `fn` runs once every earlier caller's with the
 * same key has ended, in the turn {@link turns} gives it, so no caller wakes
 * another and one whose request ended cannot hold the rest.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { locks } from '@yaks/fp'
 *
 * let lock = locks(), order: string[] = []
 * let step = (name: string) => async () => void order.push(name)
 * await Promise.all([lock('k', step('a')), lock('k', step('b'))])
 * assertEquals(order, ['a', 'b'])
 * ```
 */
export let locks = (
  clock: Clock = system,
): <T>(key: string, fn: () => Promise<T>) => Promise<T> => {
  let lines = new Map<string, { turn: () => Turn; waiting: number }>()
  return async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    let line = lines.get(key)
    if (!line) lines.set(key, line = { turn: turns(clock), waiting: 0 })
    line.waiting++
    let turn = line.turn()
    try {
      await turn.ready
      return await fn()
    } finally {
      turn.end()
      if (!--line.waiting && lines.get(key) == line) lines.delete(key)
    }
  }
}

/// map(inc)([1, 2]) -> [2, 3]
/** A list's items mapped. */
export let map =
  <X, Y>(fn: (x: X, i: number) => Y) => (xs: readonly X[]): Y[] => xs.map(fn)

/// filter(isNil)([1, null]) -> [null]
/** The items `pred` holds for. */
export let filter =
  <X>(pred: (x: X, i: number) => unknown) => (xs: readonly X[]): X[] =>
    xs.filter(pred)

/// reject(isNil)([1, null]) -> [1]
/** The items `pred` does not hold for. */
export let reject: <X>(
  pred: (x: X, i: number) => unknown,
) => (xs: readonly X[]) => X[] = compose(filter, negate)

/// cmp(1, 2) -> -1
/// cmp('b', 'a') -> 1
/// cmp(2, 2) -> 0
/// cmp([1, 'b'], [1, 'a']) -> 1
/// cmp([1], [1, 0]) -> -1
/// cmp(1, '1') -> -1
/// cmp({ cmp: () => 1 }, 0) -> 1
/// [10, 9, 1].sort(cmp) -> [1, 9, 10]
/**
 * A three-way comparison, for `sort`: -1, 0 or 1. Lists compare item by
 * item, a value with a `cmp` method compares itself, and values of two types
 * order by the type's name, so a mixed list still sorts one way.
 */
export let cmp = <T>(a: T, b: T): number =>
  typeof a == 'object' && a != null && 'cmp' in a && typeof a.cmp == 'function'
    ? a.cmp(b)
    : typeOf(a) != typeOf(b)
    ? cmp(typeOf(a), typeOf(b))
    : Array.isArray(a) && Array.isArray(b)
    ? a.slice(0, b.length).reduce((c, x, i) => c || cmp(x, b[i]), 0) ||
      cmp(a.length, b.length)
    : a < b
    ? -1
    : a > b
    ? 1
    : 0

/// same({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }) -> true
/// same({ a: 1, b: 2 }, { b: 2, a: 1 }) -> true
/// same({ a: 1 }, { a: 1, b: null }) -> false
/// same([1, 2], { 0: 1, 1: 2 }) -> false
/**
 * Whether two values hold the same data: the same scalar, or lists and plain
 * objects whose items hold the same data under the same keys, in whatever
 * order an object's keys were written.
 */
export let same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (!a || !b || typeof a != 'object' || typeof b != 'object') return false
  if (Array.isArray(a) != Array.isArray(b)) return false
  let x = a as Record<string, unknown>, y = b as Record<string, unknown>
  let keys = Object.keys(x)
  return keys.length == Object.keys(y).length &&
    keys.every((k) => Object.hasOwn(y, k) && same(x[k], y[k]))
}

/// bsearch(3)([1, 2, 4]) -> 2
/// bsearch(2)([1, 2, 2, 4]) -> 3
/// bsearch(0)([1]) -> 0
/// bsearch(5)([]) -> 0
/**
 * Where `x` goes in a list sorted by `cmp`: after every item that is not
 * greater, so inserting there keeps the list sorted and equal items in the
 * order they came.
 */
export let bsearch = <T>(x: T) => (xs: readonly T[]): number => {
  let lo = 0, hi = xs.length
  while (lo < hi) {
    let mid = (lo + hi) >> 1
    if (cmp(x, xs[mid]) < 0) hi = mid
    else lo = mid + 1
  }
  return lo
}

/// [1, 2, 3, 10].map(backoff) -> [1000, 2000, 4000, 300000]
/** A bounded exponential wait, in milliseconds. */
export let backoff = (attempts: number): number =>
  Math.min(300_000, 1000 * 2 ** (attempts - 1))

/** The time code keeps: what time it is, and a callback after a delay that
 * the returned function cancels. Code that reads the time or sets a timer
 * takes one, so a test hands it a clock of its own (@yaks/testing `clock()`)
 * instead of faking the runtime's, which every other test in the runtime
 * shares. */
export type Clock = {
  now: () => number
  after: (ms: number, callback: () => void) => () => void
  /** How a retry waits before it asks again ({@link pause}); unset, `ms`
   * passes on `after`. A clock over fakes that fail the same way however long
   * they wait, as a test kernel's do, passes it at once. */
  pause?: (ms: number) => Promise<void>
}

// The longest delay one runtime timer holds, about 24.8 days: a longer one
// is cut to a millisecond and fires at once.
let LONGEST = 2 ** 31 - 1

/** The runtime's clock: `Date.now` and `setTimeout`, set again as many times
 * as a delay longer than one timer holds takes. */
export let system: Clock = {
  now: () => Date.now(),
  after: (ms, callback) => {
    let timer: ReturnType<typeof setTimeout>
    let wait = (left: number) => {
      timer = setTimeout(
        () => left > LONGEST ? wait(left - LONGEST) : callback(),
        Math.min(left, LONGEST),
      )
    }
    wait(ms)
    return () => clearTimeout(timer)
  },
}

/** An idempotent read asked a second time once `grace` passes unanswered;
 * the first answer wins. One stalled trip in a slow service's tail then
 * costs `grace`, not its own length. Where a second asking could not be sent
 * yet, `room` says so, and it is looked at again each `grace`. It fails only
 * once every read it sent has failed, with the first one's error. */
export let hedge = <T>(
  read: () => Promise<T>,
  grace: number,
  time: Clock = system,
  room: () => boolean = () => true,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    let errors: unknown[] = [], flying = 0
    let cancel = () => {}
    let fly = (n: number) => {
      flying++
      read().then((value) => {
        cancel()
        resolve(value)
      }, (error) => {
        errors[n] = error
        if (--flying == 0) cancel(), reject(errors[0])
      })
    }
    let wait = () => {
      cancel = time.after(grace, () => room() ? fly(1) : wait())
    }
    wait()
    fly(0)
  })

/**
 * A deadline on someone else, counted in time this thread could hear them:
 * `lapse` runs once `ms` of it has gone by, unless the function returned
 * cancels it first. A plain timer blames the other side for this thread's own
 * stalls (a long synchronous call, a starved CPU): the runtime runs a timer
 * that fell due during one before the answer that arrived beside it. So the
 * time goes by in beats of `beat` ms, and a beat that comes more than a beat
 * late counts nothing, which lets what waited behind the stall land first.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * import { heard } from '@yaks/fp'
 *
 * let now = 0, due: [number, () => void][] = [], lapsed = false
 * let clock = {
 *   now: () => now,
 *   after: (ms: number, fn: () => void) => (due.push([now + ms, fn]), () => {}),
 * }
 * let run = (to: number) => { now = to; due.splice(0).forEach(([, fn]) => fn()) }
 * heard(3000, () => lapsed = true, clock)
 * run(1000), run(60_000) // a minute-long stall counts nothing
 * run(61_000)
 * assert(!lapsed)
 * run(62_000)
 * assert(lapsed)
 * ```
 */
export let heard = (
  ms: number,
  lapse: () => void,
  clock: Clock = system,
  beat = 1000,
): () => void => {
  let left = ms
  let cancel = () => {}
  let wait = () => {
    let step = Math.min(beat, left)
    let set = clock.now()
    cancel = clock.after(step, () => {
      let late = Math.max(0, clock.now() - set - step)
      if (late <= beat) left -= step + late
      if (left > 0) wait()
      else lapse()
    })
  }
  wait()
  return () => cancel()
}

/** What `asking` answers within `ms` heard on `clock` ({@link heard}), or
 * null once they lapse. What it throws in time is thrown. */
export let within = <T>(
  asking: Promise<T>,
  ms: number,
  clock?: Clock,
): Promise<T | null> =>
  new Promise<T | null>((resolve, reject) => {
    let cancel = heard(ms, () => resolve(null), clock)
    asking.then(resolve, reject).finally(cancel)
  })

/** A wall-clock budget for an answer. */
export type Deadline = {
  wait?: number | null
  clock?: Clock
  failed?: (error: unknown) => void
}

/** Answer with `none` and report when the budget lapses. An error after the
 * answer still reaches the reporter. An error in time is thrown to the caller. */
export let deadline = <T>(
  asking: Promise<T>,
  { wait, clock = system, failed }: Deadline,
  none: T,
  label: string,
): Promise<T> =>
  wait == null ? asking : new Promise((answer, reject) => {
    let expired = false
    let cancel = clock.after(wait, () => {
      expired = true
      answer(none)
      failed?.(
        new DOMException(`${label} timed out after ${wait} ms`, 'TimeoutError'),
      )
    })
    asking.then((value) => {
      cancel()
      answer(value)
    }, (error) => {
      cancel()
      if (expired) failed?.(error)
      else reject(error)
    })
  })

/**
 * What `look` answers once it answers something, looked at every `beat` ms,
 * or null once `ms` heard ({@link heard}) on `clock` have gone by. Looks run
 * on `clock` and on the runtime's timers (`ticks`) alike, so a clock that
 * stands still or races ahead, as a test's does, neither stops them nor
 * outruns them. Waits on state other callers change, held as a value: the
 * promise it answers is made and settled in the caller's own context, so no
 * other request can drop its wake (see {@link Scope}).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { waitFor } from '@yaks/fp'
 *
 * let shared: { answer?: string } = {}
 * setTimeout(() => shared.answer = 'landed', 20)
 * assertEquals(await waitFor(() => shared.answer, 1000), 'landed')
 * assertEquals(await waitFor(() => undefined, 30), null)
 * ```
 */
export let waitFor = <T>(
  look: () => T | null | undefined,
  ms = Infinity,
  { clock = system, beat = 5, ticks = system }: {
    clock?: Clock
    beat?: number
    ticks?: Clock
  } = {},
): Promise<T | null> => {
  let seen = look()
  if (seen != null) return Promise.resolve(seen)
  let { promise, resolve } = resolvers<T | null>()
  let cancels: (() => void)[] = []
  let quiet = () => cancels.splice(0).forEach((cancel) => cancel())
  let stop = Number.isFinite(ms)
    ? heard(ms, () => (quiet(), resolve(null)), clock)
    : () => {}
  let poll = () => {
    quiet()
    let v = look()
    if (v == null) return arm()
    stop()
    resolve(v)
  }
  let arm = () => {
    cancels.push(ticks.after(beat, poll))
    if (clock != ticks) cancels.push(clock.after(beat, poll))
  }
  arm()
  return promise
}

/** A timer cut short by a signal; a cancelled wait resolves without work. */
export let sleep = (
  ms: number,
  signal?: AbortSignal,
  clock: Clock = system,
): Promise<void> =>
  new Promise((wake) => {
    // A clock may call back before `after` returns.
    let cancel = () => {}
    let done = () => {
      cancel()
      signal?.removeEventListener('abort', done)
      wake()
    }
    cancel = clock.after(ms, done)
    signal?.addEventListener('abort', done, { once: true })
    if (signal?.aborted) done()
  })

/** `work`, until `signal` aborts: the wait then ends at once with the signal's
 * reason, whether or not the work heeds it. The work itself goes on, and what
 * it later answers or fails with is dropped. */
/// await unless(undefined, Promise.resolve(1)) -> 1
export let unless = <T>(
  signal: AbortSignal | undefined,
  work: Promise<T>,
): Promise<T> =>
  !signal ? work : new Promise<T>((ok, no) => {
    let quit = () => no(signal.reason)
    signal.addEventListener('abort', quit, { once: true })
    if (signal.aborted) quit()
    work.then(ok, no).finally(() => signal.removeEventListener('abort', quit))
  })

/** A retry's wait of `ms` before it asks again: the clock's own `pause`,
 * else a {@link sleep} on it. */
/// let skipped = { ...system, pause: () => Promise.resolve() }
/// await pause(60_000, skipped) -> undefined
export let pause = (ms: number, clock: Clock = system): Promise<void> =>
  clock.pause ? clock.pause(ms) : sleep(ms, undefined, clock)

/** Where `sharing` keeps answers by key: a Map, a WeakMap, or any store of
 * the same four calls. It holds values, never a promise. */
export type Kept<K, T> = {
  has(key: K): boolean
  get(key: K): T | undefined
  set(key: K, value: T): unknown
  delete(key: K): unknown
}

/** A {@link Kept} that forgets each value `ms` after it was kept, by `clock`:
 * for answers that may change, held only as long as they may be stale. */
/// let ago = 0
/// let fading = expiring<string, number>(10, { now: () => ago })
/// fading.set('a', 1)
/// [fading.get('a'), (ago = 10, fading.has('a'))] -> [1, false]
export let expiring = <K, T>(
  ms: number,
  clock: Pick<Clock, 'now'> = system,
): Kept<K, T> => {
  let at = new Map<K, [value: T, kept: number]>()
  let live = (key: K) => {
    let held = at.get(key)
    if (held && clock.now() - held[1] < ms) return held
    at.delete(key)
  }
  return {
    has: (key) => !!live(key),
    get: (key) => live(key)?.[0],
    set: (key, value) => at.set(key, [value, clock.now()]),
    delete: (key) => at.delete(key),
  }
}

/** Keeps work alive past the caller that began it, as a Worker's `waitUntil`
 * does. */
export type Hold = (work: Promise<void>) => void

/** Who may share work still under way: an object standing for one I/O
 * context (a Worker's request, a Durable Object), or undefined, which shares
 * nothing. A promise settles safely only in the context that made it: a
 * Worker drops a wake one request gives another once that request has ended
 * (`handle_cross_request_promise_resolution`). So work under way is shared
 * only within a scope, and what outlives one is a value. */
export type Scope = () => object | undefined

// Work under way, by scope, group and key.
let flights = new WeakMap<object, WeakMap<object, Map<unknown, unknown>>>()

let flight = <T>(
  owner: object | undefined,
  group: object,
  key: unknown,
  read: () => Promise<T>,
  hold?: Hold,
): Promise<T> => {
  if (!owner) return read()
  let groups = flights.get(owner)
  if (!groups) flights.set(owner, groups = new WeakMap())
  let pending = groups.get(group)
  if (!pending) groups.set(group, pending = new Map())
  let had = pending.get(key) as Promise<T> | undefined
  if (had) return had
  let work = read()
  pending.set(key, work)
  let forget = () => void pending.delete(key)
  let done = work.then(forget, forget)
  hold?.(done)
  return work
}

/** Deduplicate work by group and key within the caller's scope. A call with
 * no scope runs independently. A host may keep the scoped work alive. */
export let singleFlight = (
  scope: Scope,
  hold?: Hold,
): <K, T>(group: object, key: K, read: () => Promise<T>) => Promise<T> =>
<K, T>(group: object, key: K, read: () => Promise<T>): Promise<T> =>
  flight(scope(), group, key, read, hold)

/**
 * A read every caller shares by key. Its first answer is kept in `kept` as a
 * value, and every caller after it is handed that value. While it runs, it is shared
 * only with callers in the same `scope` (a {@link Scope}): two requests that
 * ask at once read once each, and never await each other's promise. A failed
 * read keeps nothing, so the next ask reads again. Where `limit` is given, a
 * Map keeps that many keys, dropping the oldest asked. `hold` keeps a scoped
 * read alive until it lands, so its answer is kept for later callers.
 */
export let sharing = <K, T>(
  kept: Kept<K, T>,
  key: K,
  read: () => Promise<T>,
  { limit, scope, hold }: { limit?: number; scope?: Scope; hold?: Hold } = {},
): Promise<T> => {
  let lru = limit && kept instanceof Map ? kept : null
  if (kept.has(key)) {
    let had = kept.get(key) as T
    lru?.delete(key)
    lru?.set(key, had)
    return Promise.resolve(had)
  }
  return flight(scope?.(), kept, key, async () => {
    let answer = await read()
    // Another scope's read may have landed first: it stays kept, and this
    // scope answers its own.
    if (kept.has(key)) return answer
    kept.set(key, answer)
    for (let old of lru?.keys() ?? []) {
      if (lru!.size <= limit!) break
      lru!.delete(old)
    }
    return answer
  }, hold)
}

/**
 * {@link sharing}, for an answer that changes rarely and must never be waited
 * on twice: once `kept` lets a key go, the answer before it, held in `last`,
 * is handed back at once while one read refreshes both behind it, kept alive
 * by `hold`. A refresh that fails is handed to `failed` and keeps the answer
 * before, so the next ask tries again. Only the first ask for a key waits.
 */
/// let elapsed = 0
/// let fresh = expiring<string, number>(10, { now: () => elapsed })
/// let prior = new Map<string, number>()
/// let count = 0
/// let asking = () => Promise.resolve(++count)
/// let rarely = () => refreshing(fresh, prior, 'k', asking, { failed: () => {} })
/// let early = await rarely()
/// elapsed = 10
/// let stale = await rarely()
/// await new Promise((done) => setTimeout(done))
/// [early, stale, await rarely(), count] -> [1, 1, 2, 2]
export let refreshing = <K, T>(
  kept: Kept<K, T>,
  last: Kept<K, T>,
  key: K,
  read: () => Promise<T>,
  { failed, ...options }: {
    failed: (error: unknown) => void
    scope?: Scope
    hold?: Hold
  },
): Promise<T> => {
  let ask = () =>
    sharing(kept, key, async () => {
      let answer = await read()
      last.set(key, answer)
      return answer
    }, options)
  if (kept.has(key) || !last.has(key)) return ask()
  let refresh = ask().then(() => {}, failed)
  options.hold?.(refresh)
  return Promise.resolve(last.get(key) as T)
}
export { bites } from './bites.ts'
