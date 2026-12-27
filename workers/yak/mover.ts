// The rules this release's stores move by (@yaks/store/mover).
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { type Line, line as ql } from '@yaks/query'
import type { Rule } from '@yaks/store/mover'
import { metadataBackfill } from '@yaks/documents/metadata-effect'
import { operatorNameRule } from './operator-name.ts'
import { trialCompMove } from '@yaks/billing/plan-trial-graph'
import { dateDirect } from '@yaks/chat'
import {
  directoryHoldsMove,
  directoryIndexMove,
} from '@yaks/directory/directory-index-move'
import { erasedMoves } from '@yaks/directory/erased-move'
import { returnedRule } from '@yaks/tools/returned'

// This converter is rehearsed with an explicitly composed scratch vocabulary.
// Registration in hosted RULES must wait for the app/retained-vocabulary scan.
// This is only a rehearsal while old writers still set dispatch{state}.
// Keep that vocabulary and its authoritative reader until the writer cutover.
// The envelope stays on queued/active/waiting rows; settling gives it up.
export let dispatchMove = (row: Bundle): Bundle[] => {
  let dispatch = row.dispatch as Comp | undefined
  let state = dispatch?.state
  if (
    typeof state != 'string' ||
    !['queued', 'active', 'waiting', 'settled'].includes(state)
  ) {
    return []
  }
  let marks = ['admitted', 'waiting']
  let was = Object.fromEntries(marks.map((name) => {
    let mark = row[name] as Comp | undefined
    return [
      name,
      Object.fromEntries(
        ['at', 'by', 'via'].map((prop) => [prop, token(mark?.[prop])]),
      ),
    ]
  }))
  return [{
    entity: row.entity,
    dispatch: state == 'settled' ? null : { state: null },
    admitted: state == 'active' ? {} : null,
    waiting: state == 'waiting' ? {} : null,
    $was: {
      dispatch: {
        state: token(state),
        args: token(dispatch?.args),
        order: token(dispatch?.order),
      },
      ...was,
    },
  }]
}

export let dispatchRule: Rule & { find: Line } = {
  mark: 'yak/store/dispatch/1',
  find: ql`.dispatch.state=queued,active,waiting,settled&*`,
  move: dispatchMove,
}

/** The directory's journaled values, become versions. Rehearsal only: it goes
 * live, its mark in `BOUNDARIES`, once the directory has a recovery point
 * (T-10253), since older code would read a later change without its value. */
export let journalRule: Rule = {
  mark: 'yak/store/journal-versions/1',
  stores: 'directory',
  find: ql`._change`,
  move: () => [],
  work: (m, was, n, now) => {
    if (!m.journal) throw new Error('a store mover must lend its journal')
    let { after, changes, done } = m.journal(Number(was?.past ?? 0), n)
    return {
      moved: (was?.moved ?? 0) + changes,
      at: now,
      past: String(after),
      ...done ? { done: now } : {},
    }
  },
}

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
