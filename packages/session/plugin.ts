import { resultEntries } from './result-entry.ts'
import { sequencing } from './append.ts'
import { answering } from './answering.ts'
import { weighing } from './cost.ts'
// The package as a graph plugin: the vocabulary, the rules, and the audit.
//
// It needs nothing from the application — no app to speak for, no roster to
// consult — because everything it decides is about the batch and the entities
// the batch names. So the factory takes only the two things a test wants to
// hold still: the clock, and the eid a conflict row is written under.
//
// The two hooks are two phases on purpose. `precondition` refuses, inside the
// transaction, before anything moves. `audit` remembers, outside it, after the
// rollback. One of them cannot do both jobs: a refusal that could also write
// would write into the transaction it just condemned.

import { after } from '@yaks/fp'
import type { Hook, Plugin } from '@yaks/graph'
import { SESSION, sessionDoc } from './comp.ts'
import { auditing, type AuditOpts } from './audit.ts'
import { leasing } from './lease.ts'
import { addressingMail } from './mail-route.ts'
import { naming } from './naming.ts'
import { mentioning } from './mention.ts'
import { reclaiming } from './reclaim.ts'
import { reopening } from './reopen.ts'
import { routing } from './routine.ts'
import { attributing, runners, sessionEid } from './who.ts'

/** The plugin's two injection points: a clock for both stamps, and the eid a
 * conflict row is minted under. */
export type SessionOpts = AuditOpts

/**
 * The session plugin: the vocabulary ({@link sessionDoc}), a `precondition`
 * hook that has a resumed session take its task back (./reclaim.ts), refuses
 * a take of a held lock, refuses a component of this
 * package's that names the wrong kind of entity, and weighs a request's `cost`
 * at its model's price where the provider reported none ({@link weighing}),
 * marks a knock that is a helper's to take (./routine.ts), and links a
 * person's new words to the replies they answer (./answering.ts);
 * a `normalize` hook that has a session watch, by mention, each task its own
 * words name (./mention.ts);
 * an `authorize` hook that holds a write through a door's session to its own
 * writer ({@link attributing});
 * and an `audit` hook that records a collision after the rollback.
 *
 * ```ts
 * import { loadVocab } from '@yaks/vocab'
 * import { graph } from '@yaks/graph'
 * import { ram } from '@yaks/ram'
 * import { contextDoc } from '@yaks/context'
 * import { modelDoc } from '@yaks/model'
 * import { toolsDoc } from '@yaks/tools'
 * import { sessionDoc, sessions } from '@yaks/session'
 *
 * // a transcript uses four packages' components, each declared once
 * let vocab = loadVocab([sessionDoc, toolsDoc, contextDoc, modelDoc])
 * let g = graph({ storage: ram(vocab), vocab, plugins: [sessions()] })
 * ```
 *
 * The plugin runs nothing: it is the model and the rules. Entries appear, and
 * what reacts to them is {@link react}, taken as pool work by
 * {@link running} or looped by {@link settle}.
 */
export let sessions = (opts: SessionOpts = {}): Plugin => {
  let lease = leasing(opts)
  let precondition: Hook = (bundles, tx, err, ctx) =>
    after(
      after(
        reclaiming(bundles, tx, err, ctx),
        (b) => lease(b, tx, err, ctx),
      ),
      (b) =>
        after(naming(b, tx, err), (named) =>
          after(resultEntries(named, tx, err), (joined) =>
            after(
              after(
                sequencing(joined, tx, err),
                (sequenced) =>
                  answering(sequenced, tx, err, ctx),
              ),
              (placed) =>
                after(
                  weighing(placed, tx, err),
                  (weighed) =>
                    after(addressingMail(weighed, tx, err), (addressed) =>
                      after(
                        reopening(addressed, tx, err, ctx),
                        (reopened) => routing(reopened, tx, err, ctx),
                      )),
                ),
            ))),
    )
  return {
    name: '@yaks/session',
    admission: () => true,
    vocab: [sessionDoc],
    // A write through a session standing at a door is by who the door said.
    authorize: attributing,
    hooks: { normalize: mentioning, precondition, audit: auditing(opts) },
    // A session written under an alias with the harness's own id for it is
    // the entity that id names (./who.ts `sessionEid`); one with no id is
    // given a fresh eid.
    derive: {
      [SESSION]: (c) => typeof c.id == 'string' && c.id ? sessionEid(c.id) : '',
    },
    // An id meant to name a session may be the runner's own id for it, the
    // one a harness hands out (`$CLAUDE_CODE_SESSION_ID`). Only when the
    // caller says it means a session: every other id is left alone.
    address: (tx, ids, kind) => kind == SESSION ? runners(tx, ids) : new Map(),
  }
}
