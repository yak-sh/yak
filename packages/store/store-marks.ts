// The words a store object remembers of itself, one row each in its own table
// (./store-schema.ts `slotsOf`). The object's SQLite is the only memory that
// survives an eviction, and this is smaller than asking @yaks/graph to hold
// configuration as data.
import type { Mark } from './mover.ts'

/** What a store object remembers of itself, by its key. */
export type StoreMark =
  | 'directory-revision'
  // The newest revision the serving copy has confirmed (directory-copy.ts
  // `fenceTurns`), kept across incarnations.
  | 'directory-confirmed'
  // The committed fences it has not confirmed (@yaks/directory/store-fences).
  | 'directory-fences'
  | 'app-copy-revision'
  // The eid filter this store last made and told (@yaks/directory/eid-keeper
  // `Kept`).
  | 'eids'
  | 'eids-remake'
  | 'regional-route-leases'
  | 'rewind'
  // The serving copy the directory fences (directory-copy.ts `handover`).
  | 'serving-copy'
  | 'policy'
  | 'name'
  // Which of the Worker's `stacks` it is (`kind`).
  | 'kind'
  | 'vocab'
  | 'uses'
  | 'tools'
  | 'release'
  | `vocab:${string}`
  | `uses:${string}`
  | `tools:${string}`
  | `seed:${string}`
  | 'seeded'
  | `seeded:${string}`
  | 'app'
  | 'space'
  | 'access'
  | 'mail'
  // The app's own number (@yaks/phone/app-texts), empty when it has none.
  | 'phone'
  // Where the owner's copy of its mail goes, empty unless they turned it on.
  | 'bcc'
  | 'schema'
  // The Worker version, words and stamp of the last schema pass that left
  // nothing undone (`#fitting`).
  | 'fitted'
  // The same three, where a listing found the schema unmoved under them
  // (`#fitting`); the pass itself is still the next full start's.
  | 'unmoved'
  // What a store from before `deployed` was kept says instead
  // (@yaks/store/store-deployment `once`).
  | 'descriptions'
  // That a deployment pass (`#deployment`) has run here.
  | 'deployed'
  // The newest kernel heard here, and when a pass for its data is due
  // (@yaks/store/store-deployment).
  | 'kernel'
  | 'wakes'
  | 'effect-migrated'
  | 'branch-work'
  | `preview@${number}`
  | `tools@${number}`
  // The store this object was copied from (relocate.ts `copy`), until the
  // copy has forgiven what that store owed (`#forgiven`).
  | 'copied'
  // How far each rule of the mover got here (./mover.ts, and a package's own
  // beside it), under its mark.
  | Mark
  // The bytes it last told the directory it holds (`#weigh`).
  | 'weighed'
  // When it last told the directory its alarm is due (`#schedule`).
  | 'alarm-told'
  // The embedding outage its runs are riding out (`#embeds`).
  | 'embedding-outage'
  // The searchable fields its whole lexicon was last read under (`#lexicon`).
  | 'lexicon'
  // The lines its query door answered under the words it holds (@yaks/durable-object/answered).
  | 'answered'
  // The stores whose pages watch the words this app homes (`#heralds`), told
  // of each commit here (`#heralds`).
  | 'borrowers'
  // The spaces whose Operators hold a subscription reading this app
  // (`#heralds`), told of each commit here (`#heralds`).
  | 'operators'
  // One person's localStorage in a walled page (@yaks/store/page-storage):
  // their keys as one JSON object, kept here rather than as rows, which the
  // app's other readers could query.
  | `storage:${string}`
