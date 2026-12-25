# @yaks/outside

Portable bounded retries around one outside-service operation. The caller keeps
protocol parsing, authorization and durable business reconciliation; this
package owns attempt signals, safe replay and value-free health observations.

An operation names a stable service and operation, supplies transient
classification, replay policy, attempt and total timeouts, retry delay and
reporting threshold. Unknown or non-replayable calls use
`replay: { kind: 'never' }`. A live stream is marked `stream: true` and is never
retried. Ambiguous reads may use `read`; ambiguous writes may use `idempotency`
only with a provider-supported stable key.

`NotAccepted` preserves explicit evidence that a call was not accepted and is
never retried. Other failures are ambiguous. `CallFailed.raw` is the last
original error or response. Throw `AttemptFailure` with `{ error }` or
`{ response }` when a response itself indicates failure; include `cancel` to
release a discarded response body before replay. Each failed attempt emits an
`attempt-failed` observation; a subsequent success emits `upstream-recovered`.
Events contain no request or response values. `reportAfter` is operation data
for the observation owner to aggregate; this package does not store outage state
or create timers/probes.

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

## Compatibility

Portable TypeScript using `AbortController`, `AbortSignal`, `DOMException` and
`@yaks/fp`'s `Clock`; no platform API or storage.
