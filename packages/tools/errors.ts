// Expected invocation failures, shared by argument parsers and callers without
// loading the graph or the tool runner.
import type { Eid } from '@yaks/graph/bundle'
import { type Stale, STATUS, status, unheard } from '@yaks/graph/errors'

/** The refusal code on a tool result's transport metadata. */
export let REFUSAL_CODE: string = 'yak.sh/refusalCode'

// Each page script bundles its own copy of this module, so a refusal thrown by
// one script reaches another as some other copy's CallError. The mark is the
// same in every copy, and `instanceof CallError` reads it.
const REFUSAL: unique symbol = Symbol.for('yak.sh/CallError')

export class CallError extends Error {
  readonly [REFUSAL] = true
  /** What the caller can give for the call to go through, by name (`email`):
   * an agent reads the message, and a page a person reads asks them for it
   * in their own words, with a field. */
  ask?: string
  /** Any copy's CallError is one; a subclass still checks its own chain. */
  static override [Symbol.hasInstance](value: unknown): boolean {
    return this == CallError
      ? (value as { [REFUSAL]?: true } | null)?.[REFUSAL] == true
      : Function.prototype[Symbol.hasInstance].call(this, value)
  }
  constructor(
    public code: string,
    public summary: string,
    public detail?: string,
  ) {
    super(detail ? `${summary}\n${detail}` : summary)
    this.name = 'CallError'
  }
}

/** An operation was declined before it started and can be tried again. */
export class Busy extends Error {
  override name = 'Busy'
  constructor(message: string, public after: number) {
    super(message)
  }
}

/** Recovery for a failed precondition on a recorded invocation's claim. */
export let claimConflict = (error: Error): string | undefined => {
  let { eid, comp, prop, current } = error as Partial<Stale>
  if (
    error.name != 'Stale' || comp != 'execution' || prop != 'by' ||
    typeof eid != 'string'
  ) return
  let holder = typeof current == 'string'
    ? `The execution claim for call ${eid} belongs to runner ${current}.`
    : `Call ${eid} no longer has an execution claim.`
  return `${holder} Read the call with graph_show. If it is running, wait for its result. ` +
    `Read any recorded result with graph_query using .result.call=${eid}. ` +
    'If you are updating pending calls, re-query with .call !execution !interrupted ' +
    'and your original filters, then retry with only the calls that still match.'
}

/** A stored claim exists but no result does. The caller must reconcile it:
 * running the tool again could repeat an effect the outside world already
 * saw. */
export class UnfinishedCall extends Error {
  constructor(public call: Eid) {
    super('Call execution was started without a recorded result: ' + call)
    this.name = 'UnfinishedCall'
  }
}

/** Work cut off deliberately, not a refusal or a defect. */
export class Interrupted extends Error {
  code: string
  constructor(message: string, code = 'aborted') {
    super(message)
    this.name = 'Interrupted'
    this.code = code
  }
}

/** Say a refusal once when its message already starts with its code. */
export let refusalText = (code: string, message: string): string => {
  let first = /^\w+/.exec(message)?.[0]
  return first && first.toLowerCase() == code.toLowerCase()
    ? message
    : [code, message].filter(Boolean).join(': ')
}

let codes: Record<string, number> = {
  access: 403,
  arguments: 400,
  conflict: 409,
  limit: 429,
  missing: 404,
  unavailable: 503,
}

/** The HTTP status a failure answers with: a refusal's, by its code, else
 * the graph's table (@yaks/graph `status`, 500 for a defect).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { CallError, statusOf } from './errors.ts'
 *
 * assertEquals(statusOf(new CallError('missing', 'no app a/b')), 404)
 * assertEquals(statusOf(new Error('boom')), 500)
 * ```
 */
export let statusOf = (e: unknown): number =>
  e instanceof CallError ? codes[e.code] ?? STATUS[e.code] ?? 400 : status(e)

/** A thrown invocation refusal as its JSON HTTP answer, and a service that
 * did not answer for now (@yaks/graph `unheard`) as `unavailable`. Defects
 * are thrown through so the host's failure boundary can report them. */
export let refused = (
  e: unknown,
  shape: 'detail' | 'message' = 'detail',
): Response => {
  let code = e instanceof CallError
    ? e.code
    : unheard(e)
    ? 'unavailable'
    : e instanceof Error
    ? e.name.toLowerCase()
    : 'refused'
  let statusCode = statusOf(e)
  if (statusCode >= 500 && !(e instanceof CallError) && !unheard(e)) throw e
  let message = e instanceof Error ? e.message : String(e)
  return Response.json({
    error: shape == 'message' ? message : { code, message },
  }, { status: statusCode })
}
