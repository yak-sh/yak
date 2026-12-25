# @yaks/outside

Portable bounded retries around one outside-service operation. The caller keeps
protocol parsing, authorization and durable business reconciliation; this
package owns attempt signals, safe replay and value-free health observations.

An operation names a stable service and operation, supplies transient
classification, replay policy, attempt and total timeouts, retry delay and
reporting threshold. Unknown or non-replayable calls use
`replay: { kind: 'never' }`. A live stream is marked `stream: true` and is never
retried. Ambiguous reads may use `read`. An ambiguous write may use `idempotent`
when sending it again leaves the same state (a PUT of the whole value, a DELETE
by name), or `idempotency` with a provider-supported stable key. `retryDelay`
answers how long to wait before the next attempt, or undefined to end the call
there, its last response still readable.

`NotAccepted` preserves explicit evidence that a call was not accepted and is
never retried. Other failures are ambiguous. `CallFailed.raw` is the last
original error or response. Throw `AttemptFailure` with `{ error }` or
`{ response }` when a response itself indicates failure; include `cancel` to
release a discarded response body before replay.

`asked` is `call` for a client whose callers read the service's own failures. It
throws the last error as `original` gives it, or answers the last response. A
response an observer counted is thrown in its `CallFailed` instead.
`heard(error)` says whether an observer has counted an error.

`observe` hears an `attempt-failed` event for each failed attempt and an
`answered` event for each call that succeeded, since the failure an answer ends
may have been met by another call in another process. Each event names its
service, operation, `scope` and `reportAfter`, and no request or response value.
`scope` is a stable, opaque name for one of several independent upstreams, such
as an account. `reportAfter` (fifteen minutes by default) is how long the
operation may keep failing before that is a bug. A call neither waits for its
observer nor fails by it, and this package stores no outage state and creates no
probes: [@yaks/tracker](../tracker/README.md#outside-services) counts the
failures and opens the bug. A `CallFailed` whose attempts were transient and
observed is `counted`, so a reporter that catches it does not count it again.
`original(error)` answers the provider's own error out of a `CallFailed`, marked
`counted` where it was, for a client that throws it on unchanged. A call around
another tells its observer of no failure the inner call has counted.

```ts ignore
import { call, type Operation } from '@yaks/outside'

let read: Operation = {
  service: 'catalog',
  name: 'lookup',
  replay: { kind: 'read' },
  transient: (failure) => failure.error instanceof TypeError,
  attempts: 3,
  attemptTimeout: 2_000,
  totalTimeout: 5_000,
  retryDelay: (_failure, retry) => retry * 100,
  reportAfter: 10_000,
}
let item = await call(read, async (signal) => {
  let response = await fetch('https://catalog.invalid/item', { signal })
  if (!response.ok) throw new Error(`catalog status ${response.status}`)
  return response.json()
})
```

`@yaks/outside/http` sends one HTTP request this way. `http(operation, send)`
answers any response that is not the service's own failure (`passing`: a 5xx or
a 429), refusals included, and throws a `CallFailed` for the rest. `backoff`
declares an operation's attempts from the pauses between them.

```ts
import { equal } from '@yaks/testing'
import { backoff, http } from '@yaks/outside/http'

let sent = 0
let answer = await http(
  {
    service: 'catalog',
    name: 'item',
    replay: { kind: 'read' },
    ...backoff([1, 1]),
  },
  () =>
    Promise.resolve(new Response(null, { status: ++sent == 1 ? 503 : 200 })),
)
equal([answer.status, sent], [200, 2])
```

`sentOnce(name, send, observe)` is a `fetch` for a caller that passes answers on
or reads them itself, such as a proxy or an SDK: each request goes once, and a
5xx is counted and then answered as it came.

Also in `@yaks/outside/http`, `unconnected(error)` says whether a failed fetch
never reached the service, the proof a write needs before it goes again, and
`retryAfter(headers)` reads the wait a service names, in milliseconds.

## Compatibility

Portable TypeScript using `AbortController`, `AbortSignal`, `DOMException` and
`@yaks/fp`'s `Clock`; no platform API or storage.
