/**
 * @yaks/tools — a tool is a function that takes entity patches and returns
 * entity patches; a `call` entity is the stored record of having asked for
 * one. This package runs the function and keeps that record.
 *
 * A caller invokes a tool directly: `call()` writes the `call` entity, runs
 * the function named by `call.to` with the call's bundles and a context
 * carrying the caller's identity, and applies what the function returned
 * together with a `result{call, ms}` entity whose id is derived from the rule
 * that emits it. Nothing polls the graph — a call another process wrote, or
 * one deferred by a `wake` component, is picked up by registering those same
 * rules as effects (@yaks/effects `on`). See ./runner.ts for the claim, crash
 * recovery, and scheduling.
 *
 * @module
 */

export { callDoc, toolDoc, toolsDoc } from './vocab.ts'
export {
  ailing,
  CHECK,
  checked,
  checks,
  type Finding,
  type Level,
} from './check.ts'
export {
  CallError,
  parsed,
  resolved as resolveReferences,
  unreferenced,
} from './args.ts'
export { said, TOLD, told } from './said.ts'
export { persist } from './persist.ts'
export {
  answerOf,
  faulted,
  MOST,
  OPEN,
  pending,
  READY,
  RULES,
  structured,
  texts,
  toolEid,
  toolRow,
  WOKEN,
  worded,
  WORDS,
} from './result.ts'
export {
  became,
  type Invocation,
  keeps,
  type Opts,
  reconcile,
  type Refusal,
  type Refused,
  type Reply,
  type Runner,
  runner,
  UnfinishedCall,
} from './runner.ts'
export { valueIn } from './value.ts'
export { actionable, exceptionOf } from './fault.ts'
export { display } from './display.ts'
export { type Watch, watched } from './watch.ts'
export { did, doing, type Step, stepOf, type Steps, titleOf } from './title.ts'

export {
  executionComputed,
  executionDerived,
  executionState,
  Interrupted,
} from './state.ts'

export {
  type Description,
  type Provider,
  type Registry,
  registry,
} from './registry.ts'

export { CUT, heard, invoke, type Land, refusalOf } from './invoke.ts'
