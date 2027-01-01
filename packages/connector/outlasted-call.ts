// A call that outlasts its caller (T-141686). An agent's client waits about a
// minute for a tool call (the claude.ai connector said "The operation timed
// out." at 60 s), and a release can take longer: one that compiles in a cold
// container, or again under a compiler rollout, released jeff/yak-sh v42 92 s
// after it was asked, to a caller that had heard a timeout. A Worker cannot
// finish work after it answers (`waitUntil` lends 30 s), so a tool that may
// take longer than its caller waits (`outlasts`) runs in a Durable
// Object, one per caller, tool and target (./outlast-home.ts),
// where pending I/O keeps the object up until the work ends (wrangler.toml
// `durable_object_io_tasks_prevent_eviction`). Each set of arguments is a run
// of its own inside it.
//
// The door waits {@link PATIENCE} for it, and within that the answer is the
// tool's own. Past it, the answer says the call is still running, and what it
// is doing, where the tool has said (`doing`). The next
// call with the same key joins a run still going, or is handed the answer of
// one nobody heard, once, in place of running again.
import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { evicted, jittered, retried } from '@yaks/durable-object/resets'
import { type Clock, system } from '@yaks/fp'
import { type Heard, HELD, PATIENCE, WAITED } from '@yaks/tools/outlast'
import { CallError } from '@yaks/tools/errors'
import type { Caller } from '@yaks/identity/session'
import type { Outside, Talk } from './person-said.ts'
import { reported } from '@yaks/workerd/defects'
import { opened, seal } from '@yaks/platform/seal'
import { left } from '@yaks/workerd/waits'
import { homeOf } from './outlast-home.ts'

/** Whose work a call is: the agent's conversation, and the person's words
 * where the call carries them. */
export type AppWork = { talk: Talk; words?: string }

/** The Operator's space and reach a call must reopen. */
export type OperatorScope = {
  space: string
  administrative?: boolean
  local: boolean
}

/** A call, as the door hands it to the object: the tool, what it was asked,
 * and who asked through which credential. */
export type Asked = {
  tool: string
  args: Record<string, unknown>
  call?: string
  person: string
  who?: Caller
  mcpSession?: string
  /** the agent's conversation it is work for (@yaks/operator/app-working) */
  work?: AppWork
  /** the conversation outside yaks.app it came from (`Outside`) */
  talk?: Outside
  operator?: OperatorScope
  patience?: number
  /** Read this run's answer without starting any work. */
  pickup?: string
  run?: string
  receipt?: string
  /** Say how the run this receipt names ended, and start none. */
  recover?: boolean
}

/** One object, as the door asks it for a run. */
export type ToolRun = {
  call(asked: Asked, object?: string): Promise<Heard>
  invoke(object: string, key: string, asked: Asked): Promise<Heard>
  invokeOperator(object: string, key: string, asked: Asked): Promise<Heard>
  /** How the run an Operator's call started ended, starting none. */
  recoverOperator(object: string, key: string, asked: Asked): Promise<Heard>
  /** Keep which run a short handle names, for the caller this object is of. */
  issue(handle: string, result: Result): Promise<void>
  issued(handle: string): Promise<Result | undefined>
}

/** The objects by name. */
export type Runs = {
  idFromName(name: string): unknown
  get(id: unknown): ToolRun
}

/** The objects calls outlast their callers in, each also
 * doing what a host adds (`More`), such as preparing a preview. */
export type Outlasts<More = unknown> = {
  idFromName(name: string): unknown
  get(id: unknown): ToolRun & {
    effect(attempt: string): Promise<void>
  } & More
}

let heardFrom = async (
  objects: Runs,
  object: string,
  asked: Asked,
  time: Clock,
  marks: string[],
): Promise<Heard> => {
  let id = objects.idFromName(homeOf(object))
  let start = time.now()
  let patience = asked.patience ?? PATIENCE
  let next = () => ({
    ...asked,
    patience: Math.max(0, patience - (time.now() - start)),
  })
  let sends = 0
  let failed = 0, backoff = 0
  let send = async (invoke: (stub: ToolRun) => Promise<Heard>) => {
    sends++
    let at = time.now()
    try {
      return await invoke(objects.get(id))
    } catch (error) {
      failed += time.now() - at
      throw error
    }
  }
  let { receipt, who } = asked
  let key = receipt
    ? derivedEid(JSON.stringify([
      object,
      receipt,
      who?.via,
      who?.instrument,
      who?.connection ?? who?.grant,
    ]))
    : mint()
  let invoking = () =>
    send((stub) => {
      if (asked.pickup) return stub.call(next(), object)
      // An older object lacks this method and refuses, where it would take the
      // same call to `invokeOperator` for a new run.
      if (asked.recover) return stub.recoverOperator(object, key, next())
      // An older object ignores the Operator scope on the connector endpoint.
      if (asked.operator) return stub.invokeOperator(object, key, next())
      return stub.invoke(object, key, next())
    })
  let pause = jittered(time)
  try {
    return await retried(invoking, true, evicted, async (ms) => {
      let at = time.now()
      try {
        await pause(ms)
      } finally {
        backoff += time.now() - at
      }
    })
  } catch (error) {
    // The previous deploy's object still accepts the legacy call. Workerd
    // rejects the missing method before running any of the object's code.
    if (
      sends != 1 || asked.pickup || receipt || !(error instanceof Error) ||
      error.name != 'TypeError' ||
      error.message !=
        'The RPC receiver does not implement the method "invoke".'
    ) throw error
    return await send((stub) => stub.call(next(), object))
  } finally {
    marks.push(`outlast_rpc;dur=${time.now() - start}`)
    // Like hops in Server-Timing, sends is a count, not a duration.
    if (sends > 1) marks.push(`outlast_sends;dur=${sends}`)
    if (failed) marks.push(`outlast_failed_rpc;dur=${failed}`)
    if (backoff) marks.push(`outlast_backoff;dur=${backoff}`)
  }
}

let said = (body: string, value?: Record<string, unknown>, call?: string) => [{
  entity: { eid: '$said' },
  content: { body },
  output: { ...call ? { source: call } : {}, ...value ? { value } : {} },
}]

// A late answer is the run a caller was told to call again for, which ended
// between its calls: this call started nothing, and the next one runs anew.
// It never says the run is still going, so a caller polling for that ends.
let earlier = (name: string, asked: string) =>
  `This is how the ${name} asked at ${asked} with the same arguments ended; ` +
  'it ended between calls, so this call started nothing. Changes made ' +
  `after it was asked are not in it: call ${name} again to run it anew.\n`

/** The run a handle names, and whose it is. */
export type Result = {
  key: string
  tool: string
  asked: string
  run?: string
  person: string
  scope: string | null
}

let scopeOf = (who?: Caller) =>
  who?.agent == 'operator' && who.actor
    ? `operator:${who.actor}:${who.instrument ?? ''}`
    : who?.spaceEid ?? who?.space ?? null

// A model copies a handle by writing it out again, and one of 630 characters
// came back with a digit changed. So a handle is the start of its run's id,
// kept in an object of the caller's own, where no other caller's is found.
let SHORT = /^[0-9a-f]{10}$/
let shortOf = (run: string) => run.replaceAll('-', '').slice(0, 10)

let handlesOf = (
  objects: Runs,
  person: string,
  scope: string | null,
  time: Clock = system,
) =>
<T>(ask: (stub: ToolRun) => Promise<T>): Promise<T> => {
  let id = objects.idFromName(`handles|${JSON.stringify([person, scope])}`)
  return retried(
    async () => await ask(objects.get(id)),
    true,
    evicted,
    jittered(time),
  )
}

// The whole result sealed is the handle where the short one can't be kept: an
// object of the previous deploy has no `issue`.
let handleFor = async (
  objects: Runs,
  result: Result,
  secret: string,
  time: Clock,
): Promise<string> => {
  if (result.run) {
    let handle = shortOf(result.run)
    try {
      await handlesOf(objects, result.person, result.scope, time)((stub) =>
        stub.issue(handle, result)
      )
      return handle
    } catch (error) {
      if ((error as Error)?.name != 'TypeError') reported(error)
    }
  }
  return seal('tool-result', result, secret)
}

/** What a request keeps after the run's wait for the rest of its answer:
 * with the gateway's 50 s deadline, a call asked at once waits all of
 * {@link PATIENCE}. */
let REST = 10_000

/** How long the door waits on the run: the call's patience, ended
 * {@link REST} before the request answers without it (waits.ts `left`), so a
 * call asked late in its request, after a slow directory read, hears that it
 * is still running and not the request's deadline. */
let waitFor = (patience = PATIENCE, rest = left()) =>
  rest == null ? patience : Math.max(0, Math.min(patience, rest - REST))

/** The door's half: the call, run in the object for its key, and its answer
 * as the caller hears it. */
export let outlasted = async (
  objects: Runs,
  key: string,
  asked: Asked,
  progress?: string,
  secret?: string,
  include?: (header: string) => void,
  time: Clock = system,
  onContext?: (context: unknown) => Promise<void>,
): Promise<Bundle[]> => {
  let name = asked.tool
  let start = time.now()
  let marks: string[] = []
  let heard: Heard
  try {
    heard = await heardFrom(
      objects,
      key,
      { ...asked, patience: waitFor(asked.patience) },
      time,
      marks,
    )
    if (!('running' in heard) && heard.timing) marks.push(heard.timing)
    // A pickup (result_wait) waits on a run an earlier call started.
    if (asked.pickup) marks.push(`${WAITED};dur=${time.now() - start}`)
  } finally {
    if (marks.length) include?.(marks.join(', '))
  }
  if ('running' in heard) {
    let { running, doing } = heard
    let handle = secret && await handleFor(
      objects,
      {
        key,
        tool: name,
        asked: running,
        run: heard.run,
        person: asked.person,
        scope: scopeOf(asked.who),
      },
      secret,
      time,
    )
    // One next step, taken at once: it waits for the answer itself, so a
    // caller has no reason to sleep before it.
    let wait = `it waits up to ${
      Math.round((asked.patience ?? PATIENCE) / 1000)
    } seconds for the answer, so call it now without waiting first.`
    let next = handle &&
      `result_wait ${JSON.stringify({ result_handle: handle })}`
    return said(
      (doing
        ? `${name} asked at ${running} is still running: ${doing}.`
        : progress ??
          `${name} asked at ${running} is still running, and goes on.`) +
        (handle
          ? ` Call result_wait with the result_handle. Send ${next}; ${wait}`
          : ` Call ${name} again with the same arguments: ${wait}`),
      {
        running: true,
        asked: running,
        ...doing ? { doing } : {},
        ...handle ? { result_handle: handle } : {},
      },
      asked.call,
    )
  }
  let before = heard.late ? earlier(name, heard.asked) : ''
  if ('failed' in heard) {
    let failure = Error(before + heard.failed)
    reported(failure)
    throw failure
  }
  if ('refused' in heard) {
    let { code, text, summary } = heard.refused
    throw new CallError(
      code,
      summary ?? text,
      (summary ? text.slice(summary.length + 1) : '') +
          (before ? '\n' + before.trimEnd() : '') || undefined,
    )
  }
  if (!heard.late && heard.context != null) await onContext?.(heard.context)
  return heard.said.map((b) => {
    let content = b.content as { body?: string } | undefined
    return before && content
      ? { ...b, content: { ...content, body: before + (content.body ?? '') } }
      : b
  })
}

/** A handle belongs to the person and credential scope that started the run. */
export let resultOf = async (
  objects: Runs | undefined,
  secret: string | undefined,
  handle: string,
  person: string | null,
  who?: Caller,
  call?: string,
  include?: (header: string) => void,
  time?: Clock,
): Promise<Bundle[]> => {
  let named = handle.trim().replace(/^#/, '')
  let result = objects && secret && person &&
    (SHORT.test(named)
      ? await handlesOf(objects, person, scopeOf(who), time)((stub) =>
        stub.issued(named)
      )
      : await opened<Result>('tool-result', named, secret))
  if (
    !objects || !result || result.person != person ||
    result.scope != scopeOf(who)
  ) {
    throw new CallError(
      'missing',
      'No pending tool result with that handle.',
      'Copy the full result_handle from the first JSON block or structuredContent ' +
        'of the pending reply, in this conversation or your client tool history. ' +
        'Use the same sign-in and ' +
        `space scope. Completed answers are kept for ${
          HELD / 3_600_000
        } hours.`,
    )
  }
  return outlasted(
    objects,
    result.key,
    {
      tool: result.tool,
      person: result.person,
      who,
      call,
      args: {},
      pickup: result.asked,
      run: result.run,
    },
    undefined,
    secret,
    include,
    time,
  )
}
