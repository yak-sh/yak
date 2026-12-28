// The rules this release's stores move by (@yaks/store/mover).
import { line as ql } from '@yaks/query'
import type { Rule } from '@yaks/store/mover'
import { metadataBackfill } from '@yaks/documents/metadata-effect'
import { operatorNameRule } from '@yaks/directory/operator-name-move'
import { trialCompMove } from '@yaks/billing/plan-trial-graph'
import { dateDirect } from '@yaks/chat'
import {
  directoryHoldsMove,
  directoryIndexMove,
} from '@yaks/directory/directory-index-move'
import { erasedMoves } from '@yaks/directory/erased-move'
import { journalRule } from '@yaks/directory/journal-move'
import { returnedRule } from '@yaks/tools/returned'

/** Every rule a release carries. A rule leaves in the release after the sweep
 * reports every store done with it, with the old words it moved out of. */
export let RULES: Rule[] = [
  metadataBackfill,
  operatorNameRule,
  returnedRule,
  journalRule,
  {
    ...directoryIndexMove,
    stores: 'directory',
    live: 'all',
  },
  {
    ...directoryHoldsMove,
    stores: 'directory',
    core: ['holds'],
    live: 'all',
  },
  {
    mark: 'yak/store/chat-dm-expiry/1',
    stores: 'directory',
    core: ['chat_dm'],
    live: 'all',
    find:
      ql`.chat_dm.said&!chat_dm.until&.created.at&.fields=created.at,chat_dm.said`,
    move: dateDirect,
  },
  trialCompMove,
  // These delete leftovers and change no shape, so a rollback may cross them:
  // their marks stay out of `BOUNDARIES` in @yaks/admin.
  ...erasedMoves.map((rule): Rule => ({
    ...rule,
    stores: 'directory',
    live: 'all',
  })),
  // An app store's daily price wake, seeded for a day before the directory
  // alone refreshed prices (T-11874). It deletes a leftover too.
  {
    mark: 'yak/store/price-wake/1',
    stores: 'app',
    core: ['price_refresh'],
    live: 'apps',
    find: ql`.price_refresh&.fields=entity.eid`,
    move: (row) => [{ entity: { eid: row.entity.eid }, tombstone: {} }],
    purge: true,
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
