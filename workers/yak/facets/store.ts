// The capabilities only the Worker can lend its own store facets.
import type { Namespace } from '@yaks/durable-object/door'
import type { Stored as StoredOf } from '@yaks/store/stored'
import type { Env } from '../env.ts'

/** The Worker's bindings: outgoing mail for every store, and `Env` for the
 * directory's platform rules. The rules in app
 * stores receive no platform bindings, even if an app declares matching tags.
 * A stand-in may supply only the bindings its operations need. */
export type Bindings = Partial<Env> & {
  STORE?: Namespace
}

/** What a store of this Worker lends its facets. */
export type Stored = StoredOf<Bindings>

export type Options = { store: Stored }
