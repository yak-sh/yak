/**
 * @yaks/session — a session is a transcript: the entries that make it up, the
 * lock it holds, and the runner that reacts to its newest entry. The session
 * component vocabulary for a {@link https://jsr.io/@yaks/graph | @yaks/graph}.
 *
 * No running process is implied. A `session` is identity only; what it is doing
 * is read off its entries ({@link statusOf}, and the same rule expressed in SQL
 * for the derived property, {@link sessionDerived}) and never stored. An
 * `entry` is one line of the transcript, `{session, seq}`, and the component
 * beside it is what makes it one kind rather than another:
 *
 * - `content{body}` — prose. Alone it is an input, an instruction from a
 *   person or a system; with an `output{source}` beside it (the ask it answers)
 *   it is what a model returned. A `result`, `refusal` or `exception` carries its
 *   prose the same way.
 * - `ask{to, served, through}` — the runner asked a model, from the prefix
 *   ending at `through`; `served` is the model that answered, where the reply
 *   names another (an alias answered by a release). What the provider keeps about it is the provider's own component
 *   on the same entry (`@yaks/openai` declares `openai{response_id}`).
 * - `call{to, id, args, source}` — a tool the model asked for, from that ask;
 *   `result{call}` is what the tool returned.
 * - `using{provider, model, effort}` — set or switched on an input, recorded
 *   as served on an ask.
 * - `stop`, `refusal{code}`, `exception` — a stop marker; a
 *   deliberate no; what was thrown while producing the entry.
 *
 * `fork{from}` on a session continues another transcript from one of its
 * entries: the parent's entries up to it are the fork's prefix.
 * `spawned{parent, call}` records delegation independently of that prefix.
 * {@link sessionTools} exposes fork/spawn/wait; the runner delivers a child's
 * final output to its parent's queue, idempotently.
 *
 * ## The runner
 * {@link react} is one step: read the newest entry, do the one thing it calls
 * for, append what happened. {@link settle} loops it under the transcript's
 * lease, and {@link running} is the `session_run` handler any @yaks/effects
 * worker runs it by. It is handed a @yaks/model `Model` and a table of tools
 * and imports no platform API.
 *
 * ## A lock is a lease, not a patch
 * A `claim{session}` is a session's lock, stored on the entity it locks.
 * Writing one over somebody else's fails the whole batch loudly
 * ({@link Bounced}) unless the host uses a guarded {@link handoffClaim}.
 * The same session re-claiming is a
 * no-op refresh, and a release is unguarded, because releasing is how a lock is
 * handed over. The collision is recorded as a `conflict` row on the `audit`
 * phase, after the rollback. `claim.session` is declared `death: 'release'`:
 * delete a session's entity and its locks go while the documents live —
 * declared in {@link sessionDoc}, carried out by @yaks/graph's cascade.
 * {@link reapLeases} frees every lock whose holder is not a session in the
 * graph; the `@yaks/session/service` duty runs it when it starts.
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
 * @module
 */

export * from './comp.ts'
export { attemptComputed } from './attempt.ts'
export * from './bounce.ts'
export * from './lease.ts'
export * from './audit.ts'
export * from './reap.ts'
export * from './plugin.ts'
export * from './native.ts'
export * from './status.ts'
export * from './told.ts'
export * from './plan-wait.ts'
export * from './finished.ts'
export * from './cost.ts'
export * from './cost-line.ts'
export * from './who.ts'
export * from './naming.ts'
export * from './react.ts'
export * from './run.ts'
export * from './wake.ts'
export { quietSince, tailOf, underway } from './task-session.ts'
export {
  conversationOf,
  knocks,
  operatorOf,
  reported,
  startedBy,
  type Telling,
  watchers,
  writers,
} from './watch.ts'
export { handed } from './help.ts'
export {
  type Admitted,
  hear as hearComment,
  type Opening,
  start,
  type Starting,
  starting,
} from './start.ts'
export { type Handling, handling } from './handling.ts'
export { type Beside, RECALL, recall, type Recalling } from './recall.ts'
export {
  inputOf,
  type Intake,
  intake,
  itemAt,
  sessionsOn,
  take,
  taskSession,
} from './intake.ts'
export { admitNext } from './admission.ts'
export {
  asking,
  personWaits,
  queued,
  roomWait,
  subscriptionLane,
  urgencies,
} from './queue.ts'
export { OUTRANKED, sooner, urgency, type Wait, WAITS } from './waits.ts'
export { kindOf, seqOf } from './state.ts'
export * from './providers.ts'
export { asks, type Read, sessionName, sessionTitle } from './name.ts'
export {
  onAccount,
  type Titler,
  type Titles,
  type Titling,
  titling,
} from './title.ts'
export * from './readers.ts'

export * from './assign.ts'
export * from './children.ts'
export * from './working.ts'
export * from './stop.ts'
export * from './takeover.ts'
export { awaited } from './woken.ts'
export { contextManagement, contextTools } from './context-management.ts'
export { pruneTool } from './prune.ts'
export {
  forkAnswer,
  forkProgress,
  forkReceipt,
  INHERITED,
  settledEntry,
} from './fork.ts'
export {
  CONTEXT,
  context as compactedContext,
  tokens as estimateTokens,
} from './compact.ts'
export { summarizing } from './compact_ask.ts'
export { type Figures, meterLine, money } from './meter.ts'
export * from './answer.ts'
export {
  calledIn,
  noticeEid,
  noticeParent,
  raiseNotice,
} from './child-notice.ts'

export { appendEntry } from './append.ts'
export { imported, type Open, pieced } from './imported.ts'
export { grafted } from './graft.ts'
export { handoff, handoffOf, touched } from './handoff.ts'
export * from './timing.ts'

export * from './window.ts'
export * from './reach.ts'

export * from './cache.ts'

export { type InputText, source } from './source.ts'
export * from './asks.ts'
export * from './conversation-task.ts'
export {
  adding,
  briefing,
  briefTask,
  holding,
  opening,
  others,
} from './opening.ts'
export { type Amount, amountOf, spendAlerts } from './spend-alert.ts'
export { belowOf, lineageOf, spentOf } from './tree-meter.ts'
