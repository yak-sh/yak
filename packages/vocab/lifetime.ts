// What a component declares about its own state, where an earlier keyword
// covered the first two. The old `persist` conflated them: its value `wire`
// meant a value the server owns and stores, and there was no way to declare
// "send this to the other clients, but do not store it".
//
//   sync     who is told about a write — nobody, the server, or the peers
//   durable  how long the value lives, asked of whoever owns it
//   pace     how often a value is taken from a writer: the peers hear a
//            relayed value at most once a pace (@yaks/sync pace.ts), and a
//            store takes a stored one from each writer at most once a pace,
//            refusing the rest (@yaks/member's guard)
//   save     the query a stored entity must match before the server stores
//            a relayed value,
//            keeping the last value when its writer disconnects
//
// A page can also keep one whole entity to itself, whatever it wears, with the
// `local{}` mark (@yaks/sync `localWords`).
//
// `sync` and `durable` are independent. A cursor position is `sync: peers,
// durable: connection` — everybody watching sees it, nobody stores it, and it
// goes away with the tab that wrote it. A saved draft is `sync: none, durable:
// forever` — no one else is told about it, and this browser keeps it across a
// reload. A task is the default, `sync: server, durable: forever`. A pace
// needs somebody to take the value: a relay folds a mover's sixty writes a
// second into one a pace, where a store cannot fold one row into another and
// refuses the second instead, so a chat line is paced per person. Nothing is
// taken from a `sync: none` value, so it has no pace.
//
// The keywords are core, not @yaks/sync's: the write allowlist, the
// subscription registry and the store all decide from `sync` and `durable`,
// and a server validates every document against the meta-schema, which a
// keyword only a browser package declared would not be on.

/** Who is told about a write to a component. */
export type Sync = 'none' | 'server' | 'peers'

/** The three, in the order they widen. */
export let SYNC: Sync[] = ['none', 'server', 'peers']

/** The `sync` value a schema declares — `server` when it declares none, the
 * common case being data the server owns, so a vocabulary written for a server
 * needs no keyword at all. */
export let said = (sync: unknown): Sync =>
  SYNC.includes(sync as Sync) ? sync as Sync : 'server'

/** The `durable` value a schema declares — `forever` when it declares
 * none. */
export let kept = (durable: unknown): string =>
  typeof durable == 'string' && durable ? durable : 'forever'

let UNIT: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
}

/**
 * A `durable` value in milliseconds — `null` when it names no duration.
 * `forever` and `connection` are spans a clock cannot count, so they return
 * `null` too: a caller uses {@link ms} to decide whether to set a timer, and
 * compares the string itself for the rest.
 */
export let ms = (durable: string): number | null => {
  let m = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(durable)
  return m ? Number(m[1]) * UNIT[m[2]] : null
}

/** Whether a `durable` value is one this package understands: either of the
 * two named spans, or a duration. */
export let lives = (durable: string): boolean =>
  durable == 'forever' || durable == 'connection' || ms(durable) != null

/** A `pace` value in milliseconds — `null` when a component declares none, or
 * none a clock can count, and every write is taken as it is made. */
export let paced = (pace: unknown): number | null =>
  typeof pace == 'string' ? ms(pace) || null : null

/** A `save` query — `null` when absent, blank, or a duration. Query grammar
 * is checked by the graph that evaluates the declaration. */
export let saved = (save: unknown): string | null =>
  typeof save == 'string' && save.trim() &&
    !/^[+-]?\d+(?:\.\d+)?(ms|s|m|h|d)$/.test(save.trim())
    ? save
    : null
