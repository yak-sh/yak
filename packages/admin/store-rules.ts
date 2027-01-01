// The rules this release's stores move by (@yaks/store/mover).
import { line as ql } from '@yaks/query'
import type { Rule } from '@yaks/store/mover'
import { journalRule, valuesRule } from '@yaks/directory/journal-move'
import { returnedRule } from '@yaks/tools/returned'
import { notifiedRule } from './notified-move.ts'

// Every step the live apps held on 2027-01-01, 28 in five apps: the photo,
// name and review steps of two photo apps (one recipe, so they share eids), a
// coloring book's drawing steps, a video maker's, and a video copier's.
let SHIPPED = [
  '828330ac-eb6e-4f82-97bb-d219a34b3e0d',
  '0a9d6434-d187-893e-9b2b-a2aed452ce1d',
  'feeadf1a-eeb2-84b1-90c8-1973bdb61af7',
  '1ee03e57-b050-81d7-85ba-af1926906842',
  '002d8392-1c94-8d9e-a6ab-d65c0133dded',
  'b2c49c57-3676-829a-b7e4-057a6365beda',
  '307782f6-a2b7-8a63-a9c1-06d9db15f7af',
  '4029a31b-e757-8737-9a50-897d81f88ea5',
  'fae235f8-a36c-84a3-ab64-d3b0ddfe3075',
  'a98cf4b4-8d99-8bcf-a7eb-b80436fba1c8',
  '1efbc1b8-76e2-8b65-a750-0c20363db44b',
  'd4324f4c-6890-4ca1-888e-e639c857451c',
  '6d91ab4a-76c0-4ded-a97a-2b2262a33193',
  '247ff95a-3375-4d81-81d5-ba9fe53d0c1f',
  '1a5df202-5b45-8731-8ec6-06bc6f319371',
  'e66186e7-261e-4655-8303-f8645ad73b2b',
  '8c1cba95-5318-496e-9eb6-105ec6a3f03d',
  '4f66129a-8c70-43e3-a97d-cc271ef48fb3',
  '7c56ab52-c01f-465b-9308-2ca766250091',
  'ce2df58b-24ca-402c-8e32-d482da9de854',
  'c325d617-f708-465f-b54f-ae95a7575f8c',
  'ba125854-a77a-4e2e-ab47-85e4bc15e031',
  '0095a9c6-95bf-4bd0-9544-a95c1f3a8da5',
]

/** Every rule a release carries. A rule leaves in the release after the sweep
 * reports every store done with it, with the old words it moved out of. */
export let RULES: Rule[] = [
  returnedRule,
  journalRule,
  valuesRule,
  notifiedRule,
  // An app store's daily price wake, seeded for a day before the directory
  // alone refreshed prices (T-11874). It deletes a leftover and changes no
  // shape, so a rollback may cross it: its mark stays out of `BOUNDARIES` in
  // @yaks/admin.
  {
    mark: 'yak/store/price-wake/1',
    stores: 'app',
    core: ['price_refresh'],
    live: 'apps',
    find: ql`.price_refresh&.fields=entity.eid`,
    move: (row) => [{ entity: { eid: row.entity.eid }, tombstone: {} }],
    purge: true,
  },
  // The stored steps read and vouched for when a person's step began to write
  // as its author (T-13278), which run inside a write and as whoever made them
  // match. One changed since is its author's, and a step made later is not one
  // of these, whatever its eid. It only adds a property, so a rollback may
  // cross it: its mark stays out of `BOUNDARIES`.
  {
    mark: 'yak/store/step-shipped/1',
    stores: 'app',
    core: ['step'],
    live: 'apps',
    find:
      ql`.step&!step.shipped&!step.author&.entity.eid=${SHIPPED}&?created&?updated`,
    move: (row) =>
      [row.created, row.updated].every((s) =>
          !s || (s as { at: string }).at < '2027-01-01T19:00:00.000Z'
        )
        ? [{ entity: { eid: row.entity.eid }, step: { shipped: true } }]
        : [],
  },
  // Every message between friends says when it was sent, so a person's
  // newest are read from `knock.at`'s index (friends.ts `messageRows`,
  // T-5735). Only the directory holds them.
  {
    mark: 'yak/store/knock-at/1',
    stores: 'directory',
    live: 'all',
    find: ql`.knock&!knock.at&.created.at&.fields=created.at`,
    move: (row) => [{
      entity: { eid: row.entity.eid },
      knock: { at: (row.created as { at: string }).at },
    }],
  },
]
