## How long a value is kept: `durable`

**`durable`** says how long a value lives, to the place responsible for keeping
it. It is independent of `sync`. Its default is `forever`.

- **`forever`** keeps stored state until it is changed or removed. For a local
  component (`sync: none`), the client saves it in this browser's IndexedDB when
  local persistence is enabled. It is not a backup in the app's store and does
  not follow the player to another browser.
- **`connection`** on a relayed component clears it when the relay detects that
  its writing connection has closed. Another connection can take it over by
  writing it; the old connection closing then does not clear the replacement.
- **A duration**, such as `5s`, on a relayed component clears it that long after
  its last relayed write. Each write restarts the timer. Closing the writing
  connection does not clear it early: another page has the remaining time to
  take over. Expiry sends a component removal to subscribers.

Durations use `ms`, `s`, `m`, `h` or `d`, for example `100ms`, `2m` or `0.5s`. A
lifetime is not a request to remove the entity: the other components remain. For
`sync: none`, only `forever` is persisted locally; other lifetimes stay in
memory. Don't use a local duration as a countdown timer, or `durable` on a
server component as a scheduled deletion. Those declarations do not schedule
store deletion.

### Keeping typed input: drafts

A person's unsent input must not be lost. Keep it in the store as a **draft**,
not in a browser-only component. Import the public client and bind a field:

```js ignore
import { drafts } from './api/client.js'
const desk = drafts()
const unbind = desk.bind(document.querySelector('textarea'), 'recipe:notes')
```

The same person and stable **place** find the same text on every device and in
every tab. `bind` restores the field and keeps typing, including partial numbers
in a text input with `inputmode="numeric"`. A recovery copy, scoped to the app
and person, preserves pending input across reloads when the store is out of
reach. Bound fields wait read-only until `me()` answers. A component that calls
`desk.type` itself, such as `Submit`, needs no wait: text typed sooner is held
in the page and joins the person's saved draft then. For a signed-out visitor,
this `drafts()` helper keeps unsent text in this browser, not in a store draft.
This does not prevent the page from saving an ordinary row to an `open` app's
shared store. The store stamps a saved row with `created.via` so the same
browser can edit it, and sign-in can attribute the row to the account. See
[Signed-out ownership in open apps](../sharing/access-settings.md#signed-out-ownership-in-open-apps).

Before replacing a field, call `unbind()`, then bind its replacement to the same
place. Keep the desk across renders; `desk.close()` stops its bindings,
subscription and timers on unmount without discarding pending text.

After validation, `await desk.spend(place, bundles)` empties the draft in the
same atomic write as what it became. It returns `true` only on acknowledgement;
a refusal or unknown outcome returns `false` and preserves the text. Include the
permissions and stale-value guards your ordinary write needs. Do not clear
`input.value` separately. `desk.text(place)` reads the latest text; pass
`drafts({report: error => showError(error)})` to show a persistence failure.

Choose place names that stay the same across renders and devices, such as
`cooking:<step-eid>:seconds`. Do not mint draft ids or copy platform internals:
`drafts` uses <https://jsr.io/@yaks/draft>'s desk and merge implementation.
