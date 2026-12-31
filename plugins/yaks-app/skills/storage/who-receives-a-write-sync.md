## Who receives a write: `sync`

**`sync`** says who is told about a component's writes. Declare it beside
`properties` in `vocab.json`:

| `sync`                 | What the writing page sees                           | What other pages see                       | What the store keeps                    |
| ---------------------- | ---------------------------------------------------- | ------------------------------------------ | --------------------------------------- |
| `server` (the default) | Its local write, reconciled with the server's answer | Stored values through their subscriptions  | Accepted writes                         |
| `peers`                | Its local write immediately                          | Relayed values through their subscriptions | Nothing unless `save` admits a snapshot |
| `none`                 | Its own value                                        | Nothing from this write                    | Nothing                                 |

A **relay** forwards a value to subscribed pages without making an ordinary
stored write. It holds the latest value so a page joining later can receive it,
but this held value is not a durable record. A server restart can lose unsaved
relay values. Subscriptions select what a page receives; `peers` does not mean
every visitor receives every value, and it is not an access setting.

The page client at `./api/client.js` routes `server` and `peers` components from
the same `apply()` call. `subscribe()` receives the relayed values, including
the latest value when a page joins. `readOnce()` reads stored rows by default.
For a mixed write, the store acknowledges its part before the client relays the
rest. A relay-only write returns once the client accepts it for delivery.
`sync: none` components and local persistence use the `@yaks/client` graph
client.

### A row this browser keeps: `local`

An entity wearing `local: {}` stays in this browser, whatever components it
wears, so one component serves a row in the store and a row for a signed-out
visitor. Every page has `local` without declaring it in `vocab.json`.

```js ignore
import { apply, subscribe } from './api/client.js'

let eid = crypto.randomUUID()
await apply({ entity: { eid }, local: {}, seen: { x: 4, z: 9 } })
await apply({ entity: { eid }, seen: { x: 5 } })
subscribe('.seen&.local', (rows) => console.log(rows))
```

- Nothing on the row is sent to the store or to other pages, deletion included.
- Its `durable: forever` components are kept in IndexedDB across reloads. Each
  signed-in person has their own rows, and so does a signed-out visitor.
- Ask for these rows with `.local`. The page answers it alone, without asking
  the store. A query with `.limit` or `.fields` shows them only when it asks for
  `.local`.
- Set `local` in the write that makes the entity. A row the store already holds
  keeps its stored copy.
