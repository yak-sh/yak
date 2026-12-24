// Expected invocation failures, shared by argument parsers and callers without
// loading the graph or the tool runner.
import type { Eid } from '@yaks/graph/bundle'
import { type Stale, STATUS, status, unheard } from '@yaks/graph/errors'

/** The refusal code on a tool result's transport metadata. */
export let REFUSAL_CODE: string = 'yak.sh/refusalCode'
export let REFUSAL_COMMANDS: string = 'yak.sh/refusalCommands'

/** A command reference in refusal text, never inferred from caller input. */
export type CommandRef = {
  start: number
  end: number
  name: string
  args?: Record<string, unknown>
}

export type RefusalText = { text: string; commands: CommandRef[] }

/** A suggested tool call. Without args, refer to the tool by name only. */
export let commandRef = (
  name: string,
  args?: Record<string, unknown>,
): RefusalText => {
  // An argument left undefined is one the call leaves out.
  args &&= Object.fromEntries(
    Object.entries(args).filter(([, value]) => value !== undefined),
  )
  let text = args === undefined ? name : `${name}(${
    Object.entries(args).map(
      ([key, value]) => `${key}: ${JSON.stringify(value)}`,
    ).join(', ')
  })`
  return { text, commands: [{ start: 0, end: text.length, name, args }] }
}

/** Join prose and suggested calls, retaining the positions of only those calls. */
export let refusalWords = (...parts: (string | RefusalText)[]): RefusalText => {
  let text = ''
  let commands: CommandRef[] = []
  for (let part of parts) {
    if (typeof part == 'string') text += part
    else {
      let at = text.length
      commands.push(...part.commands.map((c) => ({
        ...c,
        start: c.start + at,
        end: c.end + at,
      })))
      text += part.text
    }
  }
  return { text, commands }
}

/** Render only marked command references; all other text stays verbatim. */
export let renderCommands = (
  text: string,
  commands: unknown,
  render: (ref: CommandRef) => string,
): string => {
  if (!Array.isArray(commands)) return text
  let end = 0
  let out = ''
  for (let ref of commands) {
    if (
      !ref || !Number.isInteger(ref.start) || !Number.isInteger(ref.end) ||
      ref.start < end || ref.end <= ref.start || ref.end > text.length ||
      typeof ref.name != 'string' || !/^[\w-]+$/.test(ref.name) ||
      (ref.args !== undefined &&
        (!ref.args || typeof ref.args != 'object' || Array.isArray(ref.args) ||
          Object.keys(ref.args).some((key) => !/^[\w-]+$/.test(key))))
    ) return text
    out += text.slice(end, ref.start) + render(ref)
    end = ref.end
  }
  return out + text.slice(end)
}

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
  summary: string
  detail?: string
  commands?: CommandRef[]
  constructor(
    public code: string,
    summary: string | RefusalText,
    detail?: string | RefusalText,
  ) {
    let body = typeof summary == 'string' &&
        (detail === undefined || typeof detail == 'string')
      ? undefined
      : detail
      ? refusalWords(summary, '\n', detail)
      : refusalWords(summary)
    super(body?.text ?? (detail ? `${summary}\n${detail}` : summary as string))
    this.name = 'CallError'
    this.summary = typeof summary == 'string' ? summary : summary.text
    this.detail = typeof detail == 'string' ? detail : detail?.text
    if (body?.commands.length) this.commands = body.commands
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
  return `${holder} Read the call by id. If it is running, wait for its result. ` +
    `Find any recorded result by querying .result.call=${eid}. ` +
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
